"""One native video call or standalone audio original per process. UTF-8 JSON in/out.

The host resolves the current session's opaque video_id BEFORE starting this
worker. Only request.path may address the local file. No model, network, logs,
temporary media, persistent history, or per-session quota in this process.
"""
import base64
from contextlib import closing
from fractions import Fraction
import hashlib
import importlib.util
import io
import json
import logging
import math
import os
from pathlib import Path
import stat
from struct import unpack_from
import sys
import wave
import zlib

WINDOWS = __name__ == '__main__' and sys.argv[1:2] == ['--windows']
av = Image = None
windows_runtime_error = None
if WINDOWS:
    import sysconfig

    if (sys.implementation.name != 'cpython' or sys.version_info[:2] != (3, 12) or
            sys.platform != 'win32' or sysconfig.get_platform() != 'win-amd64'):
        windows_runtime_error = 'python'
    else:
        try:
            from PIL import Image
        except (ImportError, OSError):
            windows_runtime_error = 'dependencies'
else:
    try:
        import av
        from PIL import Image
    except (ImportError, OSError):
        av = None

# https://developers.openai.com/api/docs/guides/tools-video-understanding
# https://developers.openai.com/api/reference/resources/responses/methods/create
# The host must also check media *including replay* across all calls in a request.
MIB = 1024 * 1024
MAX_FRAMES = 16_384
RATE = 24_000
SMALLER = 'Read too large. Request shorter intervals, fewer frames or smaller images, then continue.'
CHANGED = 'The attached recording changed. Attach the intended recording again.'
BAD_AUDIO = 'Expected a standalone PCM WAV, MPEG Layer III MP3 or AAC-LC M4A matching the requested format.'
MAX_AUDIO_SECONDS = 20 * 60
MAX_INLINE = 50 * MIB
MAX_DECODED = 64 * MIB
AUDIO_PREFIX = {'wav': 'data:audio/wav;base64,', 'mp3': 'data:audio/mpeg;base64,', 'm4a': 'data:audio/mp4;base64,'}
MAX_WINDOWS_MP4 = 256 * MIB
MAX_WINDOWS_PIXELS = 16 * MIB
MOV_OPTIONS = {'enable_drefs': '0', 'use_absolute_path': '0', 'protocol_whitelist': 'none'}

# Zlib + base64 of an original 0.3 s MP4: three red 16×16 H.264 frames at
# 10 fps and 24 kHz mono AAC silence. No user data and no encoder is needed
# at self-check time. Keep it in memory and never return the media to the host.
CHECK_SAMPLE = (
    'eNqVlEGL00AUgN+kqVZZtLJddpEeoqwg6C5N0bIIQlSEHsSL2JOCaSdt4yZNNjMN7IJSxIOI3taLd+/+hB5EPHnz'
    '4kHwIHjdX1DfpBM7ybZFh768mffezMu896UAYHT5fuiywAfQQGiUuh13TD+8ZgJAqRs5DuquT23+Q4N76GvUt01z'
    '26zVQKtZZ9C56rx6eePca9DKR2Ow4h0otZ6QDeNkKhhSvPXeqB9mDVbjMBtVfOMHQYxOz4/7FDKj8BuAXAUC4jcb'
    'JBuVX1uwdBTw1vd5ZO/i/BHfTXIWjp+GeWF5nrl5y1IANh3KGeqq4zE+2yHPTfaSzz51bZwYPs3f/TLKCjz8lCy2'
    '+tSLUk/sUkeNbOE6aNoD6jkihuz57qCLk0rsJ4eqr7lJp74qjZyuco2VYeQZ8gVNxtsezj8wzqgS804gsqAU4tJl'
    'aKJuLozIj43JBJ9X8NQ75Pb49OQnVHqovx+URUPEg1hHF58S0Ptfz34RF2rzSFZSv5sewnhS5TQldlIX8wq+vGoX'
    'UkVbJ2dLxUDfQZYSWEc5JQX3dgLFJ/L3UfaRprdLaNLm0ETI/1O8hCZd7tWKi2l6PEazMY8mFgwHauQDXFOFpo+S'
    'pjLzM4f+C0lckvQ8R9IA/2jsY9cm0w9HvCqOhsNo0sDCaDS6hHXUUa9ba4nzmUDgWxEtxdVS6xecwBnRsohMY6at'
    '/YuIiClJRJK2i0orWOg5LDTZTolWsiYyLrXv5NARuKzJmGViKEiJdU0ghLKH8gLlPOuFVCSIAs9LcyffTJW1eyHM'
    'PERmFfrmkHJR2+u+w9MaX1AbjpBEdhh6atNLLlL1B1Oztsk='
)

# The Windows software H.264 decoder can reject tiny coded surfaces. Use
# an independent 64×48 baseline clip (three red frames and mono AAC silence).
CHECK_WINDOWS_SAMPLE = (
    'eNqVVc9rJEUUrp4fMS6LZDGLQXIocQUPyaR7dnaIgYbJxuAIioKYk8tQ01Uz3Uz/SlVNktmD5OBBhb3uwZsX8SLs'
    'TQSVgAuyCN5EV0RUUNaL+yeMX3V6nM5sEtbKvKpX7331XvV7X3cIIbSnR2mgkoiQEjErpM72PCdKGw4hZL4nhYDv'
    'i4gz/WuJvAZfs15znJpj26Rkt56C8+W56njc+mX776/+ut/+/PbKT/T+8/88PKg3G3SVeokU1Gleg9quwbT2+pvb'
    'r6w26ObOFnxceHBsJekoFD1N67Z9dbVu1w3a1zrdWFvb39+v7QVcJCGLa4nsr5m4NV9HITBJqoMkVhvUY13muTaV'
    'ouc6lItumHgD197AH2UxC0dKmB2NhMsDRtWwC82mqRoBjrkjuevUbEAw0Sg4ELxjYpkTHcnivnCdJvV8mUSsg6MO'
    '1VKEYaCAWD9Y556G4u1GmLlg/GYSC7furDgO7TGlO6kaBCkO5QF2007S6ylhDmlf4oCCM0ySAfOx6UxtKgw8MTXY'
    'NJZZCi+ImDbXCGItZMgAgr0bDiUbdbwkSll2IdRGSxbECAGgZAbTkywSJtS+CPq+TqENxAhu15lonSiITXJPxMIb'
    'mkjZaVMRKZRv6uy5nuzRqIsymEJigwLVbLprkrt2rQk1NWGylR24zZegKC1St0GDFDVF51DyBvqz69rkEGRbFu+/'
    't3HpQ1Ja3T0im1+vk/k/Xr1378cbQ/x+s5boExMBdm7zI7rw8Z2TllbBcmyt3oqSZA/eMNrzOTkxyg8IsVaIRcxv'
    'OqyTqNl9i5w7yngf3kCtBtDf0YMsZ/nRaMhLzs9zal4z2dn2iuBaZTULlZ6eyONmZ61vI3AdCo347LO/CLlI3r6b'
    'bVZ9HsqJx7xrReSOeffaLOahMBhLoqk9KIt7URa0eM0r/Ni3zMGUwmNcHMqQ5hesK90NoX+itOIFzG3z1TmjFObB'
    'bdLG2j4TMTuWxmPMK4i6ZV0/ujD+nSz2sf586UHLdARTtXz3g08tUvW/L31p6LcIMuelvD7p8pLSWZknOdHKitEX'
    'cfui3cgybN6MbSIUvpszNPGxXsgFZ71k6iPb5psL+Q5y6xw6lU6hk2X9fxqfQ6dKfrZUPZtON45gpqfRSSXDuIh8'
    'C3teoNOdnE4LKjoR9HGopHMqvTtDpRj/vNgjj22RhclVMZpC8ayB5cPDwxdQxwrWZ1qXM+Q+psoPVViqT8/v/Enm'
    'oFmlExTJMcet/Y8iBjOfUyRru6l0gRaVGVqU8nbm1Mr2Vo6b2NdnqPMk5HKOOU9ogVKV4+9G6TPINxBz72dVP+Um'
    'gUzCcJI7e2mWVbefkqnHyrOa1R1ybWp7LRJ6UuPnig0HSSRL07DY9PkArPoX9UuIKg=='
)


class Diagnostic(Exception):
    """Only constant, non-sensitive explanations may be returned to the caller."""


class AudioFailure(Diagnostic):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def number(x):
    return type(x) in (int, float) and math.isfinite(x)


def url(kind, buf):
    return 'data:' + kind + ';base64,' + base64.b64encode(buf.getbuffer()).decode('ascii')


def local_file(path, kind):
    p = Path(path)
    # Attachments may be stored as extensionless, content-addressed files.
    suffixes = ('', '.' + kind)
    if (not p.is_absolute() or str(p).startswith(('\\\\', '//')) or p.suffix.lower() not in suffixes
            or ':' in str(p)[len(p.drive):] or p.is_reserved()):
        raise Diagnostic('An attached local recording in the requested format is required.')
    resolved = p.resolve(strict=True)
    if str(resolved).startswith(('\\\\', '//')) or resolved.suffix.lower() not in suffixes or not resolved.is_file():
        raise Diagnostic('The attached local recording is unavailable.')
    return resolved.open('rb')


def fingerprint(handle):
    info = os.fstat(handle.fileno())
    if not stat.S_ISREG(info.st_mode):
        raise Diagnostic('An attached local recording is required.')
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def select(streams):
    choices = [s for s in streams if not (s.disposition & av.stream.Disposition.attached_pic)]
    return next((s for s in choices if s.disposition & av.stream.Disposition.default),
                choices[0] if choices else None)


def check_surface(w, h):
    # Guard a single RGB allocation, not the source file's size/duration or
    # cumulative decoded pixels. PIL also applies this guard to untrusted images.
    if min(w, h) < 1 or w * h > Image.MAX_IMAGE_PIXELS:
        raise Diagnostic('Image dimensions exceed safe working memory. Request a smaller image.')


def pack_wav(pcm):
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as wav:
        wav.setparams((1, 2, RATE, 0, 'NONE', 'NONE'))
        wav.writeframes(pcm)
    return url('audio/wav', buf)


def encode_picture(image, box, size):
    if box != (0, 0, *image.size):
        image = image.crop(box)
    if image.size != size:
        image = image.resize(size, Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    image.save(buf, 'JPEG', quality=92, subsampling=0)
    if buf.tell() > 50 * MIB:
        raise Diagnostic(SMALLER)
    return url('image/jpeg', buf)


def pack_audio(pcm, samples, limit):
    if len('data:audio/wav;base64,') + 4 * ((44 + len(pcm) + 2) // 3) <= limit:
        return pack_wav(pcm)
    # Long audio can fit the wire as M4A when PCM WAV would exceed 50 MiB.
    buf = io.BytesIO()
    with av.open(buf, mode='w', format='mp4') as mux:
        stream = mux.add_stream('aac', rate=RATE)
        stream.layout, stream.bit_rate = 'mono', 96_000
        for pos in range(0, samples, 4096):
            n = min(4096, samples - pos)
            frame = av.AudioFrame(format='s16', layout='mono', samples=n)
            frame.sample_rate, frame.pts, frame.time_base = RATE, pos, Fraction(1, RATE)
            frame.planes[0].update(pcm[pos * 2:(pos + n) * 2])
            mux.mux(stream.encode(frame))
        mux.mux(stream.encode())
    result = url('audio/mp4', buf)
    if len(result) > limit:
        raise Diagnostic(SMALLER)
    return result


def chunks(source, stream, end):
    resample = av.AudioResampler(format='s16', layout='mono', rate=RATE)
    decoded_start = None
    decoded_end = 0
    for raw in source.decode(stream):
        if raw.time is None or raw.is_corrupt:
            raise Diagnostic('Audio timing or samples are damaged. Try a narrower interval.')
        if raw.time > end + .1:
            break
        if decoded_start is None:
            decoded_start = raw.pts * raw.time_base
        decoded_end = raw.time + raw.samples / raw.sample_rate
        for frame in resample.resample(raw):
            yield frame, decoded_start, decoded_end
    for frame in resample.resample(None):
        yield frame, decoded_start, decoded_end


def require_audio(condition):
    if not condition:
        raise AudioFailure('audio-invalid', BAD_AUDIO)


def wav_structure(data, decoded_width=False):
    """Require complete RIFF chunks; the WAV demuxer can ignore an incomplete tail."""
    require_audio(len(data) >= 12 and data[8:12] == b'WAVE' and data[:4] in (b'RIFF', b'RF64', b'BW64'))
    (riff_size,) = unpack_from('<I', data, 4)
    large = data[:4] != b'RIFF'
    pos, large_size, large_samples = 12, None, None
    if large:
        require_audio(riff_size == 0xffffffff and len(data) >= 48 and data[pos:pos + 4] == b'ds64')
        head_size, riff_size, large_size, large_samples, table_size = unpack_from('<IQQQI', data, pos + 4)
        # The inlined file can never need another >4 GiB chunk.
        require_audio(table_size == 0 and head_size >= 28 and 20 + head_size + (head_size % 2) <= len(data))
        pos = 20 + head_size + (head_size % 2)
    require_audio(riff_size == len(data) - 8)
    params, audio_bytes = None, None
    while pos + 8 <= len(data):
        name = data[pos:pos + 4]
        (size,) = unpack_from('<I', data, pos + 4)
        pos += 8
        if large and name == b'data' and size == 0xffffffff:
            size = large_size
        end = pos + size + (size % 2)
        require_audio(end <= len(data))
        if name == b'fmt ':
            require_audio(params is None and size >= 16)
            codec, channels, rate, byte_rate, align, bits = unpack_from('<HHIIHH', data, pos)
            if codec == 0xfffe:  # WAVE_FORMAT_EXTENSIBLE with PCM/IEEE-float subtype
                require_audio(size >= 40)
                extra, valid_bits = unpack_from('<HH', data, pos + 16)
                require_audio(extra >= 22 and 18 + extra <= size and 0 < valid_bits <= bits and
                              data[pos + 26:pos + 40] == bytes.fromhex('000000001000800000aa00389b71'))
                (codec,) = unpack_from('<H', data, pos + 24)
            require_audio(((codec == 1 and bits in (8, 16, 24, 32, 64)) or (codec == 3 and bits in (32, 64))) and
                          channels > 0 and rate > 0 and align == channels * bits // 8 and byte_rate == align * rate)
            # Packed 24-bit PCM uses a 32-bit sample when decoded.
            params = rate, channels, align, 4 if bits == 24 else bits // 8
        elif name == b'data':
            require_audio(params is not None and audio_bytes is None and size > 0 and size % params[2] == 0 and
                          (not large or size == large_size))
            audio_bytes = size
        pos = end
    require_audio(pos == len(data) and audio_bytes is not None)
    rate, channels, align, width = params
    samples = audio_bytes // align
    require_audio(not large_samples or large_samples == samples)
    return (rate, channels, samples, width) if decoded_width else (rate, channels, samples)


MPEG1_BITRATES = (0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320)
MPEG2_BITRATES = (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160)


def mp3_structure(data, gapless=False):
    """Walk every Layer III frame; do not accept FFmpeg's resynchronised subset."""
    pos, end = 0, len(data)
    if data.startswith(b'ID3'):
        require_audio(end >= 10)
        major, revision, flags, *size_bytes = data[3:10]
        require_audio(major in (2, 3, 4) and revision == 0 and all(b < 128 for b in size_bytes) and
                      not flags & {2: 0x3f, 3: 0x1f, 4: 0x0f}[major])
        pos = 10 + sum(b << shift for b, shift in zip(size_bytes, (21, 14, 7, 0)))
        if major == 4 and flags & 0x10:
            require_audio(data[pos:pos + 10] == b'3DI' + data[3:10])
            pos += 10
    if end - pos >= 128 and data[end - 128:end - 125] == b'TAG':
        end -= 128
    base = pos
    params = None
    count = 0
    xing = False
    declared = None
    trim = 0
    while pos + 4 <= end:
        a, b, c, d = data[pos:pos + 4]
        version, layer, index, rate_index = (b >> 3) & 3, (b >> 1) & 3, c >> 4, (c >> 2) & 3
        require_audio(a == 255 and b & 0xe0 == 0xe0 and version != 1 and layer == 1 and
                      1 <= index <= 14 and rate_index < 3 and d & 3 != 2)
        rate = (44_100, 48_000, 32_000)[rate_index] // {0: 4, 2: 2, 3: 1}[version]
        channels = 1 if d >> 6 == 3 else 2
        full = version == 3
        samples = 1152 if full else 576
        bitrate = (MPEG1_BITRATES if full else MPEG2_BITRATES)[index]
        frame_end = pos + (144_000 if full else 72_000) * bitrate // rate + ((c >> 1) & 1)
        side_bytes = (17 if channels == 1 else 32) if full else (9 if channels == 1 else 17)
        payload = pos + 4 + (0 if b & 1 else 2) + side_bytes
        require_audio(payload <= frame_end <= end and (params is None or params == (rate, channels, samples)))
        params = rate, channels, samples
        if count == 0 and payload + 8 <= frame_end and data[payload:payload + 4] in (b'Xing', b'Info'):
            # FFmpeg may decode a shorter file even with a stale Xing index.
            xing = True
            (flags,) = unpack_from('>I', data, payload + 4)
            index_pos = payload + 8
            extension = index_pos + sum(n for bit, n in ((1, 4), (2, 4), (4, 100), (8, 4)) if flags & bit)
            require_audio(not flags & ~0xf and extension <= frame_end)
            if flags & 1:
                (declared,) = unpack_from('>I', data, index_pos)
                index_pos += 4
            if flags & 2:
                (declared_bytes,) = unpack_from('>I', data, index_pos)
                require_audio(declared_bytes == end - base)
            if gapless and extension + 24 <= frame_end and data[extension:extension + 4] in (b'LAME', b'Lavc', b'Lavf'):
                # The optional LAME extension stores two 12-bit sample counts.
                # An untagged file offers no basis for dropping decoded samples.
                delay, both, padding = data[extension + 21:extension + 24]
                trim = (delay << 4) + (both >> 4) + ((both & 15) << 8) + padding
        count += 1
        pos = frame_end
    audio_frames = count - int(xing)
    require_audio(pos == end and audio_frames > 0 and (declared is None or declared == audio_frames))
    rate, channels, samples = params
    total = audio_frames * samples
    if gapless:
        require_audio(trim < total)
        return rate, channels, total, trim, samples if xing else 0
    return rate, channels, total


def m4a_original_duration(original):
    guard = load_worker_module('mp4_guard')
    info = guard.inspect_m4a(original)
    rate, channels, count = (info[key] for key in ('rate', 'channels', 'packets'))
    block = guard.AAC_FRAME
    # Count all decoded samples at the source layout, not PCM16/mono output
    # or edit-trimmed program material. AAC decodes to 32-bit samples in PyAV;
    # apply the same conservative budget to the Windows PCM16 negotiation.
    if (count * block * channels * 4 > MAX_DECODED or
            max(info['duration'], info['movie_duration']) > MAX_AUDIO_SECONDS):
        raise AudioFailure('audio-limit', 'The original audio exceeds the duration or decoded-size limit.')

    decoded = 0
    if WINDOWS:
        with load_worker_module('winmf').Reader(original, 'm4a') as source:
            require_audio(abs(source.duration - info['movie_duration']) <= 2e-7)  # MF 100 ns ticks
            with closing(source.original_aac(rate, channels)) as frames:
                for timestamp, pcm in frames:
                    require_audio(decoded < count and len(pcm) == block * channels * 2 and
                                  abs(timestamp - decoded * block / rate) <= 2e-7)
                    decoded += 1
    else:
        # Decode the raw media timeline so an edit cannot hide corrupt priming
        # or padding. The preflight has independently verified the program span.
        options = {**MOV_OPTIONS, 'ignore_editlist': '1', 'format_whitelist': 'mov'}
        with av.open(io.BytesIO(original), format='mov', options=options) as source:
            require_audio(len(source.streams) == len(source.streams.audio) == 1)
            stream = source.streams.audio[0]
            codec = stream.codec_context
            require_audio(codec.name == 'aac' and codec.profile == 'LC' and
                          codec.channels == channels and codec.sample_rate == rate and
                          stream.duration == info['media_samples'] and stream.time_base == Fraction(1, rate))
            codec.options = {'err_detect': 'crccheck+bitstream+buffer+explode'}
            pos, end = info['data_range']
            for packet in source.demux(stream):
                require_audio(not packet.is_corrupt)
                if not packet.size:
                    require_audio(packet.pts is None and not packet.decode())  # decoder drain
                    continue
                tick = decoded * block
                require_audio(decoded < count and packet.pos == pos and pos + packet.size <= end and
                              packet.pts == packet.dts == tick and
                              packet.duration == min(block, info['media_samples'] - tick))
                pos += packet.size
                frames = packet.decode()
                require_audio(len(frames) == 1)
                frame = frames[0]
                require_audio(not frame.is_corrupt and frame.pts == tick and frame.samples == block and
                              frame.sample_rate == rate and len(frame.layout.channels) == channels and
                              0 < frame.format.bytes <= 4)
                decoded += 1
            require_audio(pos == end and codec.profile == 'LC')
    require_audio(decoded == count)
    return float(info['duration'])


def audio_original(request, kind):
    require_audio(isinstance(kind, str) and kind in AUDIO_PREFIX and
                  (windows_runtime_error is None if WINDOWS else av is not None))
    prefix = AUDIO_PREFIX[kind]
    expected = request.get('sha256')
    require_audio(isinstance(expected, str) and len(expected) == 64)
    with local_file(request['path'], kind) as handle:
        stamp = fingerprint(handle)
        size = stamp[2]
        require_audio(size > 0)
        if len(prefix) + 4 * ((size + 2) // 3) > MAX_INLINE:
            raise AudioFailure('audio-limit', 'The original audio exceeds the inline size limit.')
        # Digest, format/decoder checks and the output all use the same immutable
        # bytes. A rename or write cannot substitute data between checking and encoding.
        original = handle.read(size + 1)
        require_audio(len(original) == size and hashlib.sha256(original).hexdigest() == expected.lower())
        if kind == 'm4a':
            duration = m4a_original_duration(original)
        elif WINDOWS:
            rate, samples = windows_original_samples(original, kind)
        else:
            rate, channels, expected_samples = (wav_structure if kind == 'wav' else mp3_structure)(original)
            if kind == 'wav' and expected_samples > rate * MAX_AUDIO_SECONDS:
                raise AudioFailure('audio-limit', 'The original audio exceeds the duration limit.')
            with av.open(io.BytesIO(original), options={'protocol_whitelist': 'none', 'format_whitelist': kind}) as source:
                require_audio(source.format.name == kind and len(source.streams.audio) == 1 and
                              all(s.type == 'audio' or (s.type == 'video' and s.disposition & av.stream.Disposition.attached_pic)
                                  for s in source.streams))
                stream = source.streams.audio[0]
                codec = stream.codec_context.name
                require_audio(codec.startswith('pcm_') if kind == 'wav' else codec in ('mp3', 'mp3float'))
                stream.codec_context.options = {'err_detect': 'crccheck+bitstream+buffer+explode'}
                samples, decoded_bytes = 0, 0
                for packet in source.demux(stream):
                    require_audio(not packet.is_corrupt)
                    for frame in packet.decode():
                        require_audio(not frame.is_corrupt and frame.samples > 0 and frame.sample_rate == rate and
                                      len(frame.layout.channels) == channels)
                        samples += frame.samples
                        decoded_bytes += frame.samples * channels * frame.format.bytes
                        if decoded_bytes > MAX_DECODED or samples > rate * MAX_AUDIO_SECONDS:
                            raise AudioFailure('audio-limit', 'The original audio exceeds the duration or decoded-size limit.')
                # Gapless MP3 metadata can remove encoder padding/delay, but cannot
                # give a file more samples than its frame headers describe.
                require_audio(samples == expected_samples if kind == 'wav' else 0 < samples <= expected_samples)
        require_audio(fingerprint(handle) == stamp)
    return dict(audio_url=prefix + base64.b64encode(original).decode('ascii'),
                duration=duration if kind == 'm4a' else samples / rate, bytes=size)


class Media:
    check_output_surface = staticmethod(check_surface)

    def __init__(self, source, need_geometry):
        self.source = source
        self.video = v = select(source.streams.video)
        self.audio = select(source.streams.audio)
        if v is None:
            raise Diagnostic('This recording contains no video track.')
        self.origin = (source.start_time or 0) / av.time_base
        self.duration = (source.duration or 0) / av.time_base
        if self.duration <= 0 and v.duration:
            self.duration = float(v.duration * v.time_base)
        if self.duration <= 0:
            raise Diagnostic('The duration could not be determined.')
        self.video_end = (float(((v.start_time or 0) + v.duration) * v.time_base) - self.origin
                          if v.duration else self.duration)
        if not need_geometry:
            return
        self.coded = v.width, v.height
        check_surface(*self.coded)
        v.codec_context.options = {'max_pixels': str(Image.MAX_IMAGE_PIXELS)}
        # PyAV exposes the MOV display rotation on decoded frames. Match the
        # geometry reported to the model to the coordinate system used by crop.
        first = next(source.decode(v), None)
        if first is None or first.rotation % 90:
            raise Diagnostic('The video has no decodable frame or uses an unsupported rotation.')
        self.rotation = first.rotation % 360
        sar = v.sample_aspect_ratio or 1
        self.unrotated = max(1, round(v.width * sar)), v.height
        check_surface(*self.unrotated)
        self.size = self.unrotated[::-1] if self.rotation % 180 else self.unrotated

    def metadata(self):
        fps = float(self.video.average_rate or self.video.guessed_rate or self.video.base_rate or 0)
        if not math.isfinite(fps) or fps <= 0:
            raise Diagnostic('The video frame rate could not be determined.')
        return dict(duration_seconds=self.duration, width=self.size[0], height=self.size[1],
                    source_fps=fps, has_audio=self.audio is not None)

    def seek(self, stream, t):
        self.source.seek(math.floor((self.origin + t) / stream.time_base), stream=stream, backward=True)

    def render(self, frame, box, size):
        if (frame.rotation % 360 != self.rotation or (frame.width, frame.height) != self.coded
                or frame.is_corrupt):
            raise Diagnostic('Frame is damaged or changes geometry. Try a different interval.')
        image = frame.to_image()
        if image.size != self.unrotated:
            image = image.resize(self.unrotated, Image.Resampling.LANCZOS)
        if self.rotation:
            image = image.rotate(self.rotation, expand=True)
        return encode_picture(image, box, size)

    def images(self, times, box, size):
        # Sparse long reads seek to each GOP. Dense reads decode forward. Hold
        # the visible frame between actual PTS values, including VFR material.
        previous = None
        stream = self.video
        stop = ((stream.start_time or 0) + stream.duration) * stream.time_base if stream.duration else None
        for t in times:
            if previous is None or t - previous > 5:
                self.seek(stream, t)
                frames = iter(self.source.decode(stream))
                current, following = None, next(frames, None)
            previous = t
            while following is not None:
                if following.time is None:
                    raise Diagnostic('Video timestamps are unavailable.')
                if following.time > self.origin + t + 1e-8:
                    break
                current, following = following, next(frames, None)
            if current is None or (stop is not None and self.origin + t >= stop):
                raise Diagnostic('No visible frame at a requested time. Try a narrower interval or audio only.')
            yield dict(timestamp_seconds=t, image_url=self.render(current, box, size))

    def sound(self, a, b, limit):
        requested = round((b - a) * RATE)
        if 2 * requested > 64 * MIB:
            raise Diagnostic(SMALLER)
        stream = self.audio
        # MOV track timing can end partway into a decoded AAC frame.
        if stream.start_time is not None:
            a = max(a, float(stream.start_time * stream.time_base) - self.origin)
            if stream.duration and stream.duration > 0:
                b = min(b, float((stream.start_time + stream.duration) * stream.time_base) - self.origin)
        if b <= a:
            return None
        if requested < 300:
            raise Diagnostic('Request at least 12.5 milliseconds of audio or frames only.')
        n = round((b - a) * RATE)
        if n <= 0:
            return None
        self.seek(stream, max(0, a - .5))  # pre-roll for codecs such as AAC
        pcm = bytearray(2 * n)
        first, last = n, 0

        for frame, _, _ in chunks(self.source, stream, self.origin + b):
            offset = round((frame.time - self.origin - a) * RATE)
            lo, hi = max(0, offset), min(n, offset + frame.samples)
            if hi > lo:
                pcm[2 * lo:2 * hi] = memoryview(frame.planes[0])[2 * (lo - offset):2 * (hi - offset)]
                first, last = min(first, lo), max(last, hi)
        if not last:
            return None
        # Preserve timing between decoded frames without padding the ends.
        pcm = memoryview(pcm)[2 * first:2 * last]
        # Local-only evidence for the compressed fallback. Do not infer the
        # duration from requested bounds or the byte length of encoded AAC.
        return dict(start_seconds=a + first / RATE, audio_url=pack_audio(pcm, last - first, min(limit, 50 * MIB)),
                     pcm_duration=len(pcm) / (2 * RATE))

    def requested_images(self, a, b, opts):
        fps = opts.get('fps') if isinstance(opts, dict) else None
        if not number(fps) or fps <= 0:
            raise Diagnostic('Specify a positive frame rate.')
        w, h = self.size
        crop = opts.get('crop')
        if crop is None:
            crop = dict(x=0, y=0, width=w, height=h)
        if not isinstance(crop, dict):
            raise Diagnostic('Specify a rectangular crop.')
        x, y, cw, ch = (crop.get(k) for k in ('x', 'y', 'width', 'height'))
        if not (all(type(t) is int for t in (x, y, cw, ch)) and 0 <= x < x + cw <= w and 0 <= y < y + ch <= h):
            raise Diagnostic('Choose a crop inside the video display dimensions.')
        target = opts.get('size')
        if target is None:
            target = dict(width=cw, height=ch)
        if not isinstance(target, dict):
            raise Diagnostic('Specify width and height.')
        ow, oh = target.get('width'), target.get('height')
        if type(ow) is not int or type(oh) is not int or not 0 < min(ow, oh) <= max(ow, oh) <= 65500:
            raise Diagnostic('Choose positive integer dimensions supported by JPEG (up to 65500 per axis).')
        self.check_output_surface(ow, oh)
        # Avoid floating-point inclusion of the exclusive end, e.g. 0.1..0.4 at 10 fps.
        start, end, rate = (Fraction(str(t)) for t in (a, b, fps))
        count = math.ceil((end - start) * rate)
        if count > MAX_FRAMES:
            raise Diagnostic(SMALLER)
        times = [float(start + i / rate) for i in range(count)]
        # A decimal approximation of a sparse rate (e.g. 1/300 fps) can
        # put the last rational point just below b but round it to b on
        # the wire. Keep the valid prefix; never emit the exclusive end.
        if len(times) > 1 and times[-1] == b:
            times.pop()
        if times[-1] >= b or any(x >= y for x, y in zip(times, times[1:])):
            raise Diagnostic('Use a lower frame rate for distinct timestamps.')
        return self.images(times, (x, y, x + cw, y + ch), (ow, oh))

    def read(self, call):
        a, b = call.get('start_seconds'), call.get('end_seconds')
        if not (number(a) and number(b) and 0 <= a < min(b, self.duration)):
            raise Diagnostic('Choose a nonempty interval inside the recording.')
        b = min(b, self.duration)
        modes = call.get('modalities')
        if not (isinstance(modes, list) and 1 <= len(modes) <= 2 and
                all(m in ('audio', 'frames') for m in modes) and len(set(modes)) == len(modes)):
            raise Diagnostic('Request frames, audio, or both.')
        # Leave space for the JSON envelope and per-frame timestamps/keys.
        remaining = 512 * MIB - 4096
        output = {}
        # Clip frames only. Mixed reads can include an audio-only tail, but
        # must not manufacture a still by extending the last visible frame.
        picture_end = min(b, self.video_end)
        if 'frames' in modes and a < picture_end:
            output['frames'] = []
            for row in self.requested_images(a, picture_end, call.get('frames')):
                remaining -= len(row['image_url']) + 128
                if remaining < 0:
                    raise Diagnostic(SMALLER)
                output['frames'].append(row)
        elif 'frames' in modes and ('audio' not in modes or self.audio is None):
            raise Diagnostic('No visible frame in this interval. Try an earlier interval or audio only.')
        if 'audio' in modes and self.audio is not None:
            audio = self.sound(a, b, remaining)
            if audio is not None:
                output['audio'] = audio
            elif not output:
                raise Diagnostic('No audio samples in this interval. Try another interval or frames only.')
        if not output:
            raise Diagnostic('This recording has no audio track. Request frames only.')
        return output


def load_worker_module(name):
    # -I excludes the script directory from sys.path. Resolve only these
    # fixed, shipped siblings; never admit a media or working directory.
    module_id = '_astra_media_' + name
    if module_id in sys.modules:
        return sys.modules[module_id]
    directory = Path(__file__).resolve().parent
    location = (directory / (name + '.py')).resolve(strict=True)
    if location.parent != directory:
        raise ImportError('Decoder backend is not a shipped sibling')
    spec = importlib.util.spec_from_file_location(module_id, location)
    module = importlib.util.module_from_spec(spec)
    sys.modules[module_id] = module
    try:
        spec.loader.exec_module(module)
    except BaseException:
        sys.modules.pop(module_id, None)
        raise
    return module


def windows_bytes(handle, size, expected):
    if size > MAX_WINDOWS_MP4:
        raise Diagnostic('The original MP4 exceeds the Windows decoder’s 256 MiB limit. Use a dedicated decoder environment.')
    data = handle.read(size + 1)
    if len(data) != size or (expected is not None and
            (not isinstance(expected, str) or len(expected) != 64 or
             hashlib.sha256(data).hexdigest() != expected.lower())):
        raise Diagnostic(CHANGED)
    return data


def windows_video(data, call, metadata):
    timeline = load_worker_module('mp4_guard').inspect_mp4(data, media_starts=True)
    with load_worker_module('winmf').Reader(data, 'mp4', single_use=True) as source:
        del data  # MF owns a private copy; don't overlap the original with RGB surfaces.
        media = WindowsMedia(source, timeline)
        return media.metadata() if metadata else media.read(call)


def pcm_packet(pts, pcm, rate):
    if (not number(pts) or type(rate) is not int or not 1_000 <= rate <= 768_000 or
            not isinstance(pcm, bytes) or not pcm or len(pcm) % 2 or len(pcm) > MAX_DECODED):
        raise Diagnostic('Audio timing or samples are damaged. Try a narrower interval.')
    return len(pcm) // 2


class WindowsMedia(Media):
    @staticmethod
    def check_output_surface(w, h):
        check_surface(w, h)
        if w * h > MAX_WINDOWS_PIXELS:
            raise Diagnostic(SMALLER)

    def __init__(self, source, timeline):
        self.source = source
        self.duration = timeline['duration']
        self.video_end = timeline['video_end']
        self.track = timeline['audio_start'], timeline['audio_end']
        has_audio = None not in self.track
        if bool(source.has_audio) != has_audio:
            raise Diagnostic('The attached MP4 has inconsistent audio track information.')
        self.audio = True if has_audio else None
        # MF exposes unedited media timestamps. Convert to the movie timeline
        # using the structurally validated MP4 edit, both for sample placement
        # and (in reverse) when selecting a native seek position.
        self.video_offset = -timeline['video_media_start']
        self.audio_offset = self.track[0] - timeline['audio_media_start'] if has_audio else 0
        self.size = source.width, source.height
        self.check_output_surface(*self.size)

    def check_image(self, frame, size):
        pts, image = frame
        if not number(pts) or image.mode != 'RGB' or image.size != size:
            raise Diagnostic('Frame is damaged or changes geometry. Try a different interval.')
        return pts

    def metadata(self):
        fps = self.source.fps
        if not number(fps) or fps <= 0:
            raise Diagnostic('The video frame rate could not be determined.')
        with closing(self.source.images(0)) as frames:
            first = next(frames, None)
            if first is None:
                raise Diagnostic('The video has no decodable frame.')
            self.check_image(first, self.size)
        return dict(duration_seconds=self.duration, width=self.size[0], height=self.size[1],
                    source_fps=fps, has_audio=self.audio is not None)

    def images(self, times, box, size):
        # Mirror PyAV's sparse-seek/dense-decode behavior. Retain just the two
        # frames around the requested presentation time, never a frame list.
        pos = 0
        region = box[2] - box[0], box[3] - box[1]
        while pos < len(times):
            with closing(self.source.images(max(0, times[pos] - self.video_offset - .5), box=box)) as frames:
                current = None
                following = next(frames, None)
                while pos < len(times):
                    t = times[pos]
                    while following is not None:
                        pts = self.check_image(following, region)
                        if current is not None and pts < current[0]:
                            raise Diagnostic('Video timestamps are unavailable.')
                        if pts + self.video_offset > t + 1e-7:  # one MF timestamp tick
                            break
                        current, following = following, next(frames, None)
                    if current is None:
                        raise Diagnostic('No visible frame at a requested time. Try a narrower interval or audio only.')
                    yield dict(timestamp_seconds=t, image_url=encode_picture(current[1], (0, 0, *region), size))
                    pos += 1
                    if pos == len(times) or times[pos] - t > 5:
                        break

    def sound(self, a, b, limit):
        import warnings
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', DeprecationWarning)
            import audioop  # Standard library in the bundled Python 3.12.

        requested = round((b - a) * RATE)
        if 2 * requested > MAX_DECODED:
            raise Diagnostic(SMALLER)
        a, b = max(a, self.track[0]), min(b, self.track[1])
        if b <= a:
            return None
        if requested < 300:
            raise Diagnostic('Request at least 12.5 milliseconds of audio or frames only.')
        n = round((b - a) * RATE)
        if not n:
            return None
        pcm = bytearray(2 * n)
        first, last = n, 0
        last_rate, native_end, origin, produced, state = None, 0, 0, 0, None
        with closing(self.source.audio(max(0, a - self.audio_offset - .5))) as frames:
            for pts, chunk, rate in frames:
                count = pcm_packet(pts, chunk, rate)
                pts += self.audio_offset
                if pts >= b + 1 / RATE:
                    break
                if count * RATE > (MAX_DECODED // 2) * rate:
                    raise Diagnostic(SMALLER)
                if rate != last_rate or abs(native_end - pts) > 1.5 / rate:
                    # Preserve real gaps without synthesizing leading/trailing silence.
                    origin, produced, state = pts, 0, None
                native_end, last_rate = pts + count / rate, rate
                if rate != RATE:
                    chunk, state = audioop.ratecv(chunk, 2, 1, rate, RATE, state)
                offset = round((origin - a) * RATE) + produced
                produced += len(chunk) // 2
                lo, hi = max(0, offset), min(n, offset + len(chunk) // 2)
                if hi > lo:
                    pcm[2 * lo:2 * hi] = memoryview(chunk)[2 * (lo - offset):2 * (hi - offset)]
                    first, last = min(first, lo), max(last, hi)
        if not last:
            return None
        pcm = memoryview(pcm)[2 * first:2 * last]
        if len('data:audio/wav;base64,') + 4 * ((44 + len(pcm) + 2) // 3) > min(limit, MAX_INLINE):
            raise Diagnostic(SMALLER)
        return dict(start_seconds=a + first / RATE, audio_url=pack_wav(pcm), pcm_duration=(last - first) / RATE)


def windows_recording_samples(original, kind, rate, channels, expected, width, trim=0, carrier=0):
    samples = 0
    program = expected - trim
    if program * max(2, channels * width) > MAX_DECODED or program > rate * MAX_AUDIO_SECONDS:
        raise AudioFailure('audio-limit', 'The original audio exceeds the duration or decoded-size limit.')
    with load_worker_module('winmf').Reader(original, kind) as source:
        require_audio(source.has_audio)
        with closing(source.audio(0)) as chunks:
            for pts, pcm, native_rate in chunks:
                require_audio(native_rate == rate)
                samples += pcm_packet(pts, pcm, native_rate)
                if (samples * max(2, channels * width) > MAX_DECODED or
                        samples - carrier - trim > rate * MAX_AUDIO_SECONDS):
                    raise AudioFailure('audio-limit', 'The original audio exceeds the duration or decoded-size limit.')
    if kind == 'wav':
        require_audio(samples == expected)
        return samples
    # MF decodes the Xing/Info carrier as a frame and the Windows MPEG Layer
    # III decoder can discard its fixed 528 samples of synthesis priming.
    # Require the full coded count (modulo that exact loss), not any shorter
    # resynchronised subset. The verified carrier is never program material.
    raw_count = expected + carrier
    require_audio(samples > 0 and samples in (raw_count, raw_count - 528))
    return program if trim else min(expected, samples)


def windows_original_samples(original, kind):
    if kind == 'wav':
        rate, channels, count, width = wav_structure(original, decoded_width=True)
        trim = carrier = 0
    else:
        rate, channels, count, trim, carrier = mp3_structure(original, gapless=True)
        width = 4  # Bound the original Layer III samples before mono/PCM16 conversion.
    return rate, windows_recording_samples(original, kind, rate, channels, count, width, trim, carrier)


def execute(request):
    call = request.get('call') if isinstance(request, dict) else None
    if not isinstance(call, dict):
        call = {}
    operation = call.get('type')
    if operation == 'audio_original':
        try:
            return dict(output=audio_original(request, call.get('format')))
        except AudioFailure as error:
            return dict(error_code=error.code)
        except Exception:
            return dict(error_code='audio-invalid')
    metadata = operation == 'video_metadata_call'
    call_id = call.get('call_id')
    valid_id = isinstance(call_id, str) and 1 <= len(call_id) <= 64
    output_type = (operation if metadata else 'video_read_call') + '_output'
    item = dict(type=output_type, execution='client', call_id=call_id if valid_id else 'invalid')
    if output_type == 'video_read_call_output':
        item['status'] = 'completed'
    try:
        if (not valid_id or call.get('execution') != 'client' or call.get('file_id') is not None or
                not isinstance(call.get('video_id'), str) or not call['video_id'] or
                operation not in ('video_metadata_call', 'video_read_call') or
                call.get('status', 'completed') != 'completed'):
            raise Diagnostic('Expected a completed client-side media call.')
        if (WINDOWS and windows_runtime_error is not None) or (not WINDOWS and av is None):
            raise Diagnostic('The local media decoder dependencies are unavailable.')
        # Use one local handle, not a URL or filename accepted by libavformat.
        with local_file(request['path'], 'mp4') as handle:
            stamp = fingerprint(handle)
            # Digest, like path, must come from the host binding, not the call.
            expected = request.get('sha256')
            if WINDOWS:
                output = windows_video(windows_bytes(handle, stamp[2], expected), call, metadata)
            else:
                if expected is not None:
                    if (not isinstance(expected, str) or len(expected) != 64 or
                            hashlib.file_digest(handle, 'sha256').hexdigest() != expected.lower()):
                        raise Diagnostic(CHANGED)
                    handle.seek(0)
                modes = call.get('modalities')
                geometry = metadata or (isinstance(modes, list) and 'frames' in modes)
                with av.open(handle, format='mov', options=MOV_OPTIONS) as source:
                    media = Media(source, geometry)
                    output = media.metadata() if metadata else media.read(call)
            if fingerprint(handle) != stamp:
                raise Diagnostic(CHANGED)
            item['output'] = output
    except Diagnostic as error:
        item['output'] = str(error)
    except (MemoryError, OverflowError):
        item['output'] = SMALLER
    except Exception:
        if metadata:
            item['output'] = 'Unable to inspect the attached MP4.'
        else:
            item['output'] = 'Could not decode this interval. Try a smaller interval or one modality at a time.'
    return item


# Original 24 kHz mono silence, seven MPEG-2 Layer III frames without an ID3
# tag or gapless trim. Checking a decoder must not require an MP3 encoder.
CHECK_MP3 = 'eNr7/9nlCAMDA7MHkGDwcfR1NdYzNDAIpQKAGPYfaH4wzHwqmYxu/jIam79mSJoPASjmh1If0Np8ANA61to='


def check_video():
    try:
        data = zlib.decompress(base64.b64decode(CHECK_WINDOWS_SAMPLE if WINDOWS else CHECK_SAMPLE))
        call = dict(start_seconds=.1, end_seconds=.2, modalities=['frames', 'audio'], frames=dict(fps=10))
        if WINDOWS:
            output = windows_video(data, call, False)
        else:
            with io.BytesIO(data) as handle:
                with av.open(handle, format='mov', options=MOV_OPTIONS) as source:
                    media = Media(source, True)
                    output = media.read(call)
        frames = output['frames']
        if len(frames) != 1 or frames[0]['timestamp_seconds'] != .1 or output['audio']['start_seconds'] != .1:
            return 'codecs'
        _, jpeg = frames[0]['image_url'].split(',', 1)
        with Image.open(io.BytesIO(base64.b64decode(jpeg))) as image:
            if image.format != 'JPEG' or image.size != ((64, 48) if WINDOWS else (16, 16)):
                return 'codecs'
            r, g, b = image.getpixel((8, 8))
            if not (r > 180 and g < 80 and b < 90):
                return 'codecs'
        _, wav = output['audio']['audio_url'].split(',', 1)
        with wave.open(io.BytesIO(base64.b64decode(wav)), 'rb') as audio:
            if (audio.getnchannels(), audio.getsampwidth(), audio.getframerate(), audio.getnframes()) != (1, 2, RATE, 2400):
                return 'codecs'
            if len(audio.readframes(2400)) != 4800:
                return 'codecs'
        return 'ok'
    except Exception:
        return 'codecs'


def check_recording(kind):
    try:
        if kind == 'wav':
            original = base64.b64decode(pack_wav(bytes(4800)).split(',', 1)[1])
            info = wav_structure(original)
            expected = 2400
        else:
            original = zlib.decompress(base64.b64decode(CHECK_MP3))
            info = mp3_structure(original)
            expected = 4032
        if info != (RATE, 1, expected):
            return False
        if WINDOWS:
            decoded = windows_recording_samples(original, kind, RATE, 1, expected, 2 if kind == 'wav' else 4)
            return decoded == expected or (kind == 'mp3' and decoded == expected - 528)
        with av.open(io.BytesIO(original), options={'protocol_whitelist': 'none', 'format_whitelist': kind}) as source:
            if source.format.name != kind or len(source.streams.audio) != 1:
                return False
            count = 0
            for frame in source.decode(audio=0):
                if frame.is_corrupt or frame.sample_rate != RATE or len(frame.layout.channels) != 1:
                    return False
                count += frame.samples
            return count == expected
    except Exception:
        return False


def check_decoder():
    if not hasattr(hashlib, 'file_digest'):
        return {'check': 'python'}
    if WINDOWS and windows_runtime_error is not None:
        return {'check': windows_runtime_error}
    if not WINDOWS and av is None:
        return {'check': 'dependencies'}
    formats = {'mp4': check_video() == 'ok', 'wav': check_recording('wav'), 'mp3': check_recording('mp3')}
    return {'check': 'ok' if all(formats.values()) else 'codecs', 'formats': formats}


if __name__ == '__main__':
    # PyAV forwards low-level FFmpeg messages to Python's logging subsystem.
    logging.disable(logging.CRITICAL)
    args = sys.argv[2:] if WINDOWS else sys.argv[1:]
    if args == ['--check']:
        json.dump(check_decoder(), sys.stdout)
    else:
        try:
            payload = json.load(sys.stdin.buffer)
        except (ValueError, RecursionError):
            payload = None
        # Stream serialization to avoid materializing another copy of all data URLs.
        json.dump(execute(payload), sys.stdout, allow_nan=False, separators=(',', ':'))
