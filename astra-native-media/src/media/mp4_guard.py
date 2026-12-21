"""Fail-closed preflight for Windows MP4 video and standalone AAC, not a decoder.

Require a self-contained AVC video (with optional AAC-LC) or one AAC-LC track.
No fragments, references, extra tracks, or geometry the fallback cannot apply.
Treat compressed payloads and negotiated decoder output as untrusted afterward.
"""
from fractions import Fraction
from heapq import merge
from struct import calcsize, iter_unpack, unpack_from


MAX_BOXES = 4096
MAX_SAMPLES = 262_144  # per track
MAX_NALS = 1_048_576
MAX_SIDE = 4096
MAX_PIXELS = 4096 * 2160
MAX_SECONDS = 24 * 60 * 60
MATRIX = (65536, 0, 0, 0, 65536, 0, 0, 0, 1 << 30)
AAC_FRAME = 1024  # AAC-LC only; the 960-sample configuration is excluded by esds.
AAC_RATES = (96_000, 88_200, 64_000, 48_000, 44_100, 32_000, 24_000, 22_050,
             16_000, 12_000, 11_025, 8_000, 7_350)
# Use the documented Media Foundation sampling rates for both M4A backends.
M4A_RATES = frozenset(AAC_RATES[3:-1])
BRANDS = {b'isom', b'mp41', b'mp42', b'avc1', b'M4V '} | {
    b'iso' + bytes([v]) for v in range(ord('2'), ord('9') + 1)
}


def require(condition, reason='Malformed MP4 structure.'):
    if not condition:
        raise ValueError(reason)


class Bits:
    def __init__(self, data):
        self.value = int.from_bytes(data, 'big')
        self.left = len(data) * 8

    def take(self, count=1):
        self.skip(count)
        return (self.value >> self.left) & ((1 << count) - 1)

    def skip(self, count):
        require(0 <= count <= self.left, 'Truncated codec configuration.')
        self.left -= count

    def ue(self):
        zeros = 0
        while not self.take():
            zeros += 1
            require(zeros <= 31)
        return (1 << zeros) - 1 + self.take(zeros)

    def se(self):
        value = self.ue()
        return (value + 1) // 2 if value & 1 else -(value // 2)


def surface(w, h):
    require(0 < w <= MAX_SIDE and 0 < h <= MAX_SIDE and w * h <= MAX_PIXELS,
            'MP4 video dimensions exceed the fallback limits.')


def rounding(scale):
    return min(Fraction(1, scale), Fraction(1, 500))


def sps_geometry(nal, profile, width, height):
    # Inspect only the bounded SPS prefix through crop and aspect ratio.
    require(5 <= len(nal) <= 1024 and nal[0] & 0x9f == 7 and nal[1] == profile)
    bits = Bits(bytes(nal[4:]).replace(b'\x00\x00\x03', b'\x00\x00'))
    require(bits.ue() <= 31)
    if profile == 100:  # High, 8-bit YUV 4:2:0
        require(bits.ue() == 1 and bits.ue() == bits.ue() == 0)
        bits.take()  # qpprime_y_zero_transform_bypass_flag
        if bits.take():
            for size in (16, 16, 16, 16, 16, 16, 64, 64):
                if bits.take():
                    last = next_scale = 8
                    for _ in range(size):
                        if next_scale:
                            next_scale = (last + bits.se()) % 256
                        last = next_scale or last
    require(bits.ue() <= 12)  # log2_max_frame_num_minus4
    poc = bits.ue()
    require(poc <= 2)
    if poc == 0:
        require(bits.ue() <= 12)
    elif poc == 1:
        bits.take()
        bits.se(), bits.se()
        count = bits.ue()
        require(count <= 255)
        for _ in range(count):
            bits.se()
    require(bits.ue() <= 16)  # max_num_ref_frames
    bits.take()  # gaps_in_frame_num_value_allowed_flag
    w, h = (bits.ue() + 1) * 16, (bits.ue() + 1) * 16
    require(bits.take(), 'Interlaced MP4 video is not supported by the fallback.')
    surface(w, h)
    bits.take()  # direct_8x8_inference_flag
    if bits.take():
        w -= 2 * (bits.ue() + bits.ue())
        h -= 2 * (bits.ue() + bits.ue())
    require((w, h) == (width, height), 'Inconsistent MP4 video geometry.')
    if bits.take() and bits.take():  # vui_parameters_present / aspect_ratio_info_present
        ratio = bits.take(8)
        require(ratio in (0, 1) or (ratio == 255 and 0 < bits.take(16) == bits.take(16)),
                'Non-square MP4 video pixels are not supported by the fallback.')


def avcc(data, w, h):
    require(7 <= len(data) <= 16_384 and data[0] == 1 and data[1] in (66, 77, 88, 100))
    require(data[4] in (0xfc, 0xfd, 0xff) and data[5] & 0xe0 == 0xe0)
    p = 6
    for kind, count in ((7, data[5] & 31), (8, None)):
        if count is None:
            require(p < len(data))
            count = data[p]
            p += 1
        require(1 <= count <= 16)
        for _ in range(count):
            require(p + 2 <= len(data))
            size = unpack_from('>H', data, p)[0]
            p += 2
            require(1 <= size <= 1024 and p + size <= len(data) and data[p] & 0x9f == kind)
            if kind == 7:
                sps_geometry(data[p:p + size], data[1], w, h)
            p += size
    # Optional High profile extension: 4:2:0, eight bits, no SPS extensions.
    require(p == len(data) or (data[1] == 100 and data[p:] == b'\xfd\xf8\xf8\x00'))
    return 1 + (data[4] & 3)


def descriptor(data, tag):
    require(len(data) >= 2 and data[0] == tag, 'Unsupported AAC configuration.')
    length = 0
    for p in range(1, min(5, len(data))):
        value = data[p]
        length = length * 128 + (value & 127)
        if value < 128:
            end = p + 1 + length
            require(end <= len(data))
            return data[p + 1:end], data[end:]
    raise ValueError('Malformed AAC descriptor length.')


def esds(data, rate, channels):
    require(4 <= len(data) <= 1024 and data[:4] == b'\0' * 4)
    es, extra = descriptor(data[4:], 3)
    # No URL, stream dependency, or OCR stream. The five priority bits are harmless.
    require(not extra and len(es) >= 3 and es[2] & 0xe0 == 0, 'External or unsupported AAC descriptor.')
    dec, tail = descriptor(es[3:], 4)
    require(len(dec) >= 13 and dec[:2] == b'\x40\x15')
    asc, extra = descriptor(dec[13:], 5)
    sl, rest = descriptor(tail, 6)
    require(not extra and not rest and sl == b'\x02' and 2 <= len(asc) <= 8)
    bits = Bits(asc)
    require(bits.take(5) == 2, 'Expected AAC-LC audio.')
    index = bits.take(4)
    frequency = bits.take(24) if index == 15 else AAC_RATES[index] if index < len(AAC_RATES) else 0
    require(frequency == rate and bits.take(4) == channels and bits.take(3) == 0)
    if bits.left >= 17:
        require(bits.take(11) == 0x2b7 and bits.take(5) == 5 and not bits.take(),
                'AAC spectral band replication is not supported by the fallback.')
    require(not bits.take(bits.left))


def aac_access_unit(data, channels):
    # A successful MF read and correct PCM length do not prove each compressed
    # unit had audio: it can conceal corrupt packets after decoder startup.
    # Check a bounded AAC-LC envelope on both backends before decoding. This
    # is not entropy validation or an integrity check for arbitrary bit flips.
    require(3 <= len(data) <= 8192 and data[-1] != 0, 'Invalid AAC access unit.')
    padding = (data[-1] & -data[-1]).bit_length() - 1
    require((int.from_bytes(data[-2:], 'big') >> padding) & 7 == 7, 'Missing AAC end element.')
    bits = Bits(data)
    element = bits.take(3)
    for _ in range(8):  # bounded optional data/fill elements before the coded channels
        if element == 4:
            bits.skip(4)  # element_instance_tag
            align, size = bits.take(), bits.take(8)
            if size == 255:
                size += bits.take(8)
            if align:
                bits.skip(bits.left % 8)
            bits.skip(size * 8)
        elif element == 6:  # fill element, e.g. the encoder identifier
            size = bits.take(4)
            if size == 15:
                size += bits.take(8) - 1
            if size:
                require(bits.take(4) not in (13, 14), 'Unexpected AAC spectral band replication.')
                bits.skip(size * 8 - 4)
        else:
            break
        element = bits.take(3)
    require(element == channels - 1, 'Expected a coded mono or stereo AAC element.')  # SCE or CPE
    bits.take(4)  # element_instance_tag
    common_window = element == 1 and bits.take()
    if not common_window:
        bits.take(8)  # global_gain
    require(not bits.take(), 'Invalid AAC individual channel stream header.')
    short = bits.take(2) == 2  # EIGHT_SHORT_SEQUENCE
    bits.take()  # window shape
    if short:
        bits.take(11)  # max_sfb and scale_factor_grouping
    else:
        bits.take(6)  # max_sfb
        require(not bits.take(), 'AAC-LC does not support prediction.')


class MP4:
    def __init__(self, data):
        self.data = memoryview(data)
        self.boxes_left = MAX_BOXES
        self.nals_left = MAX_NALS

    def at(self, fmt, pos):
        return unpack_from('>' + fmt, self.data, pos)

    def boxes(self, start, end):
        while start < end:
            self.boxes_left -= 1
            require(self.boxes_left >= 0 and end - start >= 8)
            size, kind = self.at('I4s', start)
            header = 8
            if size == 1:
                header = 16
                require(end - start >= header)
                size, = self.at('Q', start + 8)
            require(header <= size <= end - start)
            yield kind, (start + header, start + size)
            start += size

    def children(self, box, mandatory, optional=(), repeated=()):
        children = {}
        for kind, child in self.boxes(*box):
            if kind in repeated:
                children.setdefault(kind, []).append(child)
            else:
                require(kind in mandatory or kind in optional, 'Unsupported MP4 box.')
                require(kind not in children, 'Duplicate MP4 box.')
                children[kind] = child
        require(all(kind in children for kind in mandatory))
        return children

    def payload(self, box):
        return self.data[slice(*box)]

    def full(self, box, size, versions=(0,), flags=(0,), exact=True):
        start, end = box
        require(end - start >= size and (not exact or end - start == size))
        version_flags, = self.at('I', start)
        version = version_flags >> 24
        require(version in versions and version_flags & 0xffffff in flags)
        return version

    def table(self, box, fmt, versions=(0,), empty=False):
        s, e = box
        version = self.full(box, 8, versions, exact=False)
        n, = self.at('I', s + 4)
        length = calcsize('>' + fmt)
        require(int(not empty) <= n <= MAX_SAMPLES and e - s == 8 + length * n)
        return version, n, self.data[s + 8:e]

    def times(self, box, is_movie=False):
        s, e = box
        size = 100 if is_movie else 24
        version = self.full(box, size, (0, 1), exact=False)
        require(e - s == size + 12 * version)
        scale, length = self.at('IQ' if version else 'II', s + (20 if version else 12))
        require(0 < scale <= 1_000_000_000 and 0 < length <= MAX_SECONDS * scale
                and length < (1 << (64 if version else 32)) - 1)
        if is_movie:
            require(self.at('i', s + 20 + 12 * version) == (65536,)
                    and self.at('9i', s + 36 + 12 * version) == MATRIX,
                    'Transformed MP4 movie is not supported by the fallback.')
        return scale, length

    def track_header(self, box):
        s, e = box
        version = self.full(box, 84, (0, 1), (3, 7), exact=False)
        require(e - s == 84 + 12 * version)
        tid, reserved, length = self.at('IIQ' if version else 'III', s + (20 if version else 12))
        require(tid > 0 and reserved == 0 and length > 0)
        require(self.at('9i', s + 40 + 12 * version) == MATRIX,
                'Rotated or transformed MP4 tracks are not supported by the fallback.')
        return tid, length, self.at('II', s + 76 + 12 * version)

    def metadata(self, box):
        # Parse the structural layers of passive iTunes metadata, not its values.
        self.full(box, 4, exact=False)
        children = self.children((box[0] + 4, box[1]), (b'hdlr',), (b'ilst',))
        hdlr = children[b'hdlr']
        self.full(hdlr, 24, exact=False)
        require(self.at('4s', hdlr[0] + 8) == (b'mdir',))
        if b'ilst' in children:
            for tag, item in self.boxes(*children[b'ilst']):
                require(tag != b'covr', 'MP4 cover art is not supported by the fallback.')
                item_children = self.children(item, (b'data',), (b'mean', b'name'))
                require(item_children[b'data'][1] - item_children[b'data'][0] >= 8)

    def reference(self, box):
        dref = self.children(box, (b'dref',))[b'dref']
        self.full(dref, 8, exact=False)
        s, e = dref
        require(self.at('I', s + 4) == (1,), 'Expected one local MP4 media reference.')
        children = self.children((s + 8, e), (b'url ',))
        self.full(children[b'url '], 4, flags=(1,))  # local flag, no URI bytes

    def sample_entry(self, box, video, geometry, *, original_aac=False):
        s, e = box
        self.full(box, 8, exact=False)
        require(self.at('I', s + 4) == (1,))
        kind = b'avc1' if video else b'mp4a'
        s, e = self.children((s + 8, e), (kind,))[kind]
        fixed = 78 if video else 28
        require(e - s >= fixed and self.at('IH', s) == (0, 0) and self.at('H', s + 6) == (1,),
                'Unsupported MP4 sample entry or media reference.')
        if video:
            w, h = self.at('HH', s + 24)
            surface(w, h)
            require(geometry == (w << 16, h << 16), 'Inconsistent MP4 display geometry.')
            require(self.at('H', s + 40) == (1,))  # frame_count
            children = self.children((s + fixed, e), (b'avcC',), (b'btrt', b'pasp', b'colr'))
            if b'pasp' in children:
                a, b = children[b'pasp']
                require(b - a == 8)
                x, y = self.at('II', a)
                require(0 < x == y, 'Non-square MP4 video pixels are not supported by the fallback.')
            if b'colr' in children:
                color = self.payload(children[b'colr'])
                require((len(color) == 10 and color[:4] == b'nclc')
                        or (len(color) == 11 and color[:4] == b'nclx' and color[10] in (0, 128)))
            nal_size = avcc(self.payload(children[b'avcC']), w, h)
        else:
            require(geometry == (0, 0) and self.at('II', s + 8) == (0, 0))
            channels, sample_size, padding, rate = self.at('HHII', s + 16)
            require(channels in (1, 2) and sample_size == 16 and padding == 0
                    and rate & 0xffff == 0 and 7350 <= rate >> 16 <= 48_000)
            children = self.children((s + fixed, e), (b'esds',), (b'btrt',))
            esds(self.payload(children[b'esds']), rate >> 16, channels)
            nal_size = 0
        if b'btrt' in children:
            a, b = children[b'btrt']
            require(b - a == 12)
        return (rate >> 16, channels) if original_aac else nal_size

    def roll_groups(self, tables, samples):
        require((b'sgpd' in tables) == (b'sbgp' in tables))
        if b'sgpd' in tables:
            sgpd, sbgp = tables[b'sgpd'], tables[b'sbgp']
            self.full(sgpd, 16, (1,), exact=False)
            self.full(sbgp, 12, exact=False)
            group, width, n = self.at('4sII', sgpd[0] + 4)
            require(group in (b'roll', b'prol') and width == 2 and 0 < n <= 16
                    and sgpd[1] - sgpd[0] == 16 + 2 * n)
            kind, count = self.at('4sI', sbgp[0] + 4)
            require(kind == group and 0 < count <= samples and sbgp[1] - sbgp[0] == 12 + 8 * count)
            total = 0
            for length, index in iter_unpack('>II', self.data[sbgp[0] + 12:sbgp[1]]):
                require(length > 0 and index <= n)
                total += length
            require(total == samples)

    def sample_sizes(self, box):
        s, e = box
        self.full(box, 12, exact=False)
        uniform, samples = self.at('II', s + 4)
        require(0 < samples <= MAX_SAMPLES and e - s == 12 + (0 if uniform else 4 * samples))
        return uniform, samples, self.data[s + 12:e]

    def composition(self, tables, samples, duration):
        _, n, deltas = self.table(tables[b'stts'], 'II')
        require(n <= samples)
        count = elapsed = 0
        for run, delta in iter_unpack('>II', deltas):
            require(run > 0 and delta > 0)
            count += run
            elapsed += run * delta
        require(count == samples)
        if b'ctts' not in tables:
            require(elapsed == duration)
            return 0, elapsed

        # Pair runs instead of decoding frames. Sorted intervals verify there
        # is no unexplained hole or overlap in the presentation timeline.
        version, n, offsets = self.table(tables[b'ctts'], 'II', (0, 1))
        require(n <= samples)
        src = iter_unpack('>II', deltas)
        remaining = elapsed = count = 0
        intervals = []
        for run, offset in iter_unpack('>Ii' if version else '>II', offsets):
            count += run
            require(run > 0 and count <= samples)
            while run:
                if not remaining:
                    remaining, delta = next(src)  # totals were checked above
                k = min(remaining, run)
                length = k * delta
                intervals.append((elapsed + offset, elapsed + offset + length))
                elapsed += length
                remaining -= k
                run -= k
        require(count == samples)
        intervals.sort()
        first = end = intervals[0][0]
        for a, b in intervals:
            require(a == end, 'Discontinuous MP4 composition times.')
            end = b
        # Muxers may include some of the positive composition delay in mdhd.
        # The validated sample tables, not that delay, define presentation.
        require(elapsed <= duration <= max(elapsed, end))
        return first, end

    def aac_timing(self, tables, packets, duration):
        # A partial final access unit still decodes AAC_FRAME samples. Prove
        # that stts describes the whole track and cannot hide gaps or frames.
        _, n, deltas = self.table(tables[b'stts'], 'II')
        require(n <= 2)
        count = elapsed = 0
        for i, (run, delta) in enumerate(iter_unpack('>II', deltas)):
            require(run > 0 and (delta == AAC_FRAME or (i == n - 1 and run == 1 and 0 < delta < AAC_FRAME)))
            count += run
            elapsed += run * delta
        require(count == packets and elapsed == duration, 'Inconsistent AAC sample timing.')
        return 0, elapsed

    def video_sample(self, start, end, length_size):
        picture = False
        while start < end:
            self.nals_left -= 1
            require(self.nals_left >= 0 and end - start > length_size)
            length = int.from_bytes(self.data[start:start + length_size], 'big')
            start += length_size
            kind = self.data[start] & 31
            # avc1 stores parameter sets out of band (in avcC). Don't let an
            # in-band SPS override the geometry we preflighted.
            require(0 < length <= end - start and self.data[start] < 128
                    and kind in (1, 5, 6, 9, 10, 11, 12), 'Invalid or unsupported AVC sample.')
            picture = picture or kind in (1, 5)
            start += length
        require(picture)

    def chunks(self, tables, sizes, mdat, nal_size, *, aac_channels=0):
        use64 = b'co64' in tables
        require(use64 != (b'stco' in tables))
        fmt = 'Q' if use64 else 'I'
        _, count, offsets = self.table(tables[b'co64' if use64 else b'stco'], fmt)
        _, n, layout = self.table(tables[b'stsc'], 'III')
        uniform, samples, variable = sizes
        require(n <= count <= samples)
        rows = iter_unpack('>III', layout)
        first, per_chunk, description = next(rows)
        require(first == 1 and 0 < per_chunk <= samples and description == 1)
        upcoming = next(rows, None)
        sample_index = 0
        last_end = mdat[0]
        variable = iter_unpack('>I', variable)
        for chunk, (start,) in enumerate(iter_unpack('>' + fmt, offsets), 1):
            if upcoming and chunk == upcoming[0]:
                _, per_chunk, description = upcoming
                require(0 < per_chunk <= samples and description == 1)
                upcoming = next(rows, None)
            require(not upcoming or chunk < upcoming[0] <= count)
            require(start >= last_end and sample_index + per_chunk <= samples and start < mdat[1])
            sample_index += per_chunk
            end = start
            if uniform and not (nal_size or aac_channels):
                end += uniform * per_chunk
                require(end <= mdat[1])
            else:
                for _ in range(per_chunk):
                    size = uniform or next(variable)[0]
                    require(0 < size <= mdat[1] - end, 'MP4 sample exceeds its local media data.')
                    if nal_size:
                        self.video_sample(end, end + size, nal_size)
                    if aac_channels:
                        aac_access_unit(self.data[end:end + size], aac_channels)
                    end += size
            last_end = end
            yield start, end
        require(sample_index == samples and upcoming is None)

    def edit(self, box, video, track_len, movie_scale, media_scale, first, last):
        start = media_start = 0
        segment = track_len
        if box is not None:
            elst = self.children(box, (b'elst',))[b'elst']
            version = self.full(elst, 8, (0, 1), exact=False)
            fmt = '>Qqi' if version else '>Iii'
            n, = self.at('I', elst[0] + 4)
            require(n in (1, 2) and elst[1] - elst[0] == 8 + n * calcsize(fmt))
            edits = iter_unpack(fmt, self.data[elst[0] + 8:elst[1]])
            if n == 2:
                start, empty, rate = next(edits)
                require(not video and start > 0 and empty == -1 and rate == 65536,
                        'Unsupported MP4 empty edit.')
            segment, media_start, rate = next(edits)
            require(rate == 65536 and abs(Fraction(start + segment - track_len, movie_scale)) <= rounding(movie_scale))
        require(segment > 0 and media_start >= max(0, first) and media_start < last)
        require(not video or media_start == first,
                'Trimmed video starts are not supported by the fallback.')
        # Millisecond (movie-scale) rounding is common but cannot claim audio
        # beyond its actual media duration. Allow at most one movie tick.
        available = Fraction(last - media_start, media_scale)
        requested = Fraction(segment, movie_scale)
        require(requested <= available + rounding(movie_scale), 'MP4 edit exceeds the media timeline.')
        begin = Fraction(start, movie_scale)
        return (begin, begin + min(requested, available, Fraction(track_len - start, movie_scale)),
                Fraction(media_start, media_scale))

    def track(self, box, mdat, movie_scale, movie_len, *, original_aac=False):
        trak = self.children(box, (b'tkhd', b'mdia'), (b'edts', b'udta'))
        if b'udta' in trak:
            self.user_data(trak[b'udta'])
        tid, track_len, geometry = self.track_header(trak[b'tkhd'])
        require(track_len <= movie_len)
        mdia = self.children(trak[b'mdia'], (b'mdhd', b'hdlr', b'minf'))
        media_scale, media_len = self.times(mdia[b'mdhd'])
        self.full(mdia[b'hdlr'], 24, exact=False)
        component, handler = self.at('I4s', mdia[b'hdlr'][0] + 4)
        require(component == 0 and handler in (b'vide', b'soun'), 'Unsupported MP4 track type.')
        video = handler == b'vide'
        require(not original_aac or not video, 'Expected a standalone AAC audio track.')
        header = b'vmhd' if video else b'smhd'
        minf = self.children(mdia[b'minf'], (header, b'dinf', b'stbl'))
        self.full(minf[header], 12 if video else 8, flags=(1,) if video else (0,))
        self.reference(minf[b'dinf'])
        tables = self.children(minf[b'stbl'], (b'stsd', b'stts', b'stsc', b'stsz'),
                               (b'stco', b'co64', b'ctts', b'stss', b'sdtp') if video
                               else (b'stco', b'co64', b'sgpd', b'sbgp'))
        entry = self.sample_entry(tables[b'stsd'], video, geometry, original_aac=original_aac)
        sizes = self.sample_sizes(tables[b'stsz'])
        samples = sizes[1]
        self.roll_groups(tables, samples)
        if b'stss' in tables:
            _, n, entries = self.table(tables[b'stss'], 'I')
            require(n <= samples and entries[:4] == b'\0\0\0\1')
            previous = 0
            for index, in iter_unpack('>I', entries):
                require(previous < index <= samples)
                previous = index
        if b'sdtp' in tables:
            self.full(tables[b'sdtp'], 4 + samples)
        first, last = (self.aac_timing(tables, samples, media_len) if original_aac
                       else self.composition(tables, samples, media_len))
        edit_box = trak.get(b'edts')
        timing = self.edit(edit_box, video, track_len, movie_scale, media_scale, first, last)
        require(timing[0] < timing[1])
        if original_aac:
            rate, channels = entry
            # Permit ordinary leading AAC priming (including 2112 samples),
            # not an arbitrary edited excerpt or a silent lead-in. Allow only
            # bounded tail padding and ordinary movie timebase rounding.
            begin, end, start = timing
            available = Fraction(last, rate) - start
            tail = rounding(movie_scale) + (Fraction(AAC_FRAME, rate) if edit_box is not None else 0)
            require(media_scale == rate and rate in M4A_RATES and begin == 0 and start * rate <= 3 * AAC_FRAME
                    and available - end <= tail
                    and abs(Fraction(movie_len, movie_scale) - end) <= rounding(movie_scale),
                    'Unsupported standalone AAC presentation edit.')
            pos = mdat[0]
            for chunk_start, chunk_end in self.chunks(tables, sizes, mdat, 0, aac_channels=channels):
                require(chunk_start == pos, 'Unreferenced data in standalone AAC media.')
                pos = chunk_end
            require(pos == mdat[1], 'Unreferenced data in standalone AAC media.')
            # Prefer the exact media sample clock when a slightly shorter edit
            # differs only by movie-scale rounding (e.g. 20 min + one sample).
            duration = available if available - end <= rounding(movie_scale) else end
            return dict(rate=rate, channels=channels, packets=samples, media_samples=media_len,
                        duration=duration, movie_duration=Fraction(movie_len, movie_scale), data_range=mdat)
        return tid, video, timing, self.chunks(tables, sizes, mdat, entry)

    def user_data(self, box):
        meta = self.children(box, (), (b'meta', b'free', b'skip')).get(b'meta')
        if meta is not None:
            self.metadata(meta)

    def inspect(self, media_starts=False, *, original_aac=False):
        root = self.children((0, len(self.data)), (b'ftyp', b'moov', b'mdat'), repeated=(b'free', b'skip', b'wide'))
        s, e = root[b'ftyp']
        require(self.data[4:8] == b'ftyp' and 8 <= e - s <= 128 and (e - s) % 4 == 0)
        brands = (BRANDS - {b'avc1', b'M4V '}) | {b'M4A '} if original_aac else BRANDS
        require(self.at('4s', s)[0] in brands
                and all(brand in brands for brand, in iter_unpack('>4s', self.data[s + 8:e])),
                'Unsupported MP4 file brand.')
        moov = self.children(root[b'moov'], (b'mvhd',), (b'udta', b'meta', b'free', b'skip'), (b'trak',))
        if b'udta' in moov:
            self.user_data(moov[b'udta'])
        if b'meta' in moov:
            self.metadata(moov[b'meta'])
        scale, length = self.times(moov[b'mvhd'], is_movie=True)
        tracks = moov.get(b'trak', [])
        if original_aac:
            require(len(tracks) == 1, 'Expected exactly one standalone AAC track.')
            return self.track(tracks[0], root[b'mdat'], scale, length, original_aac=True)
        require(1 <= len(tracks) <= 2, 'Expected one video track and at most one audio track.')
        ids, seen, ranges = set(), set(), []
        audio_start = audio_end = audio_media_start = video_media_start = video_end = None
        for track in tracks:
            tid, video, timing, chunks = self.track(track, root[b'mdat'], scale, length)
            require(tid not in ids and video not in seen, 'Ambiguous MP4 tracks.')
            ids.add(tid)
            seen.add(video)
            ranges.append(chunks)
            if video:
                video_end = timing[1]
                video_media_start = float(timing[2])
            else:
                audio_start, audio_end, audio_media_start = timing
        require(True in seen, 'MP4 has no video track.')
        # A muxer may end AAC a little later than video. Keep the original
        # movie-tick tolerance unless validated, contiguous audio accounts
        # for the entire short tail. Never infer coverage from mvhd alone.
        duration = Fraction(length, scale)
        if duration - video_end > rounding(scale):
            require(duration - video_end <= Fraction(1, 10) and audio_start is not None
                    and audio_start <= video_end and duration - audio_end <= rounding(scale),
                    'Unsupported or uncovered MP4 tail.')
        last = root[b'mdat'][0]
        for start, end in merge(*ranges):
            require(start >= last, 'Overlapping MP4 media chunks.')
            last = end
        if audio_start is not None:
            audio_start, audio_end, audio_media_start = map(float, (audio_start, audio_end, audio_media_start))
        result = {'duration': float(duration), 'audio_start': audio_start, 'audio_end': audio_end}
        if media_starts:
            result.update(audio_media_start=audio_media_start, video_media_start=video_media_start,
                          video_end=float(video_end))
        return result


def inspect_mp4(data: bytes, *, media_starts=False) -> dict:
    """Return movie duration and audio presentation bounds in seconds.

    With media_starts, include the exclusive video end and source-media time for each track's first
    presented instant, so the Windows fallback can translate native times
    to the movie timeline without relying on native edit-list support.
    Requires immutable bytes; does no path, network, or decoder operations.
    Raises ValueError for malformed or unsupported inputs.
    """
    require(type(data) is bytes, 'Expected immutable MP4 bytes.')
    return MP4(data).inspect(media_starts)


def inspect_m4a(data: bytes) -> dict:
    """Validate an ordinary single-track AAC-LC file and return its exact timing and layout."""
    require(type(data) is bytes, 'Expected immutable M4A bytes.')
    return MP4(data).inspect(original_aac=True)
