"""Synchronous Windows Media Foundation bridge for validated, in-memory media.

The caller validates the complete container, including local MP4 data references,
before passing bytes here. No filenames, URLs, file-backed streams, or COM
objects cross the interface. Use Reader and its iterators on the creating thread.
"""

from array import array
from contextlib import contextmanager
import ctypes as C
from functools import lru_cache
import math
from struct import unpack
from threading import get_ident
from uuid import UUID

from PIL import Image


class MediaFoundationError(Exception):
    """Static operation label and, if applicable, a native HRESULT."""


HR = C.c_int32
U32 = C.c_uint32  # UINT, DWORD, ULONG
I32 = C.c_int32  # LONG, BOOL
U64 = C.c_uint64
I64 = C.c_int64
P = C.c_void_p
PP = C.POINTER(P)
W = C.c_wchar_p
B = C.byref
TICKS = 10_000_000
MAX_BUFFER = 64 * 1024 * 1024  # single decoded surface/buffer, not cumulative
MAX_PIXELS = MAX_BUFFER // 4  # RGB32 conversion surface


class GUID(C.Structure):
    _fields_ = [('Data1', U32), ('Data2', C.c_uint16), ('Data3', C.c_uint16),
                ('Data4', C.c_uint8 * 8)]


class _VariantUnion(C.Union):
    # Two pointers cover the largest counted-array member and give native
    # pointer alignment. The two scalars are VT_I8 and VT_UI8 respectively.
    _fields_ = [('signed', I64), ('unsigned', U64), ('array', P * 2)]


class _PropVariant(C.Structure):
    _fields_ = [('vt', C.c_uint16), ('reserved', C.c_uint16 * 3), ('value', _VariantUnion)]


PG = C.POINTER(GUID)
PV = C.POINTER(_PropVariant)


def _guid(value):
    return GUID.from_buffer_copy(UUID(value).bytes_le)


def _format(type_code):
    return _guid(f'{type_code:08x}-0000-0010-8000-00aa00389b71')


_NULL_GUID = GUID()
_ATTRIBUTES = _guid('2cd2d921-c447-44a7-a13c-4adabfc247e3')
_BUFFER2D2 = _guid('33ae5ea6-4316-436f-8ddd-d73d22f829ec')
_CONTENT_TYPE = _guid('fc358289-3cb6-460c-a424-b6681260375a')
_DURATION = _guid('6c990d33-bb8e-477a-8598-0d5d96fcd88a')
_DISABLE_DXVA = _guid('aa456cfd-3943-4a1e-a77d-1838c0ea2e35')
_VIDEO_PROCESSING = _guid('fb394f3d-ccf1-42ee-bbb3-f9b845d5681d')
_MAJOR = _guid('48eba18e-f8c9-4687-bf11-0a74c9f96a8f')
_SUBTYPE = _guid('f7e34c9a-42e8-4714-b74b-cb29d72c35e5')
_SIZE = _guid('1652c33d-d6b2-4012-b834-72030849a37d')
_FRAMERATE = _guid('c459a2e8-3d2c-4e44-b132-fee5156c7bb0')
_STRIDE = _guid('644b4e48-1e02-4516-b0eb-c01ca9d49ac6')
_APERTURE = _guid('66758743-7e5f-400d-980a-aa8596c85696')
_CHANNELS = _guid('37e48bf5-645e-4c5b-89de-ada9e29b696a')
_RATE = _guid('5faeeae7-0290-4c31-9e8a-c534f68d9dba')
_BITS = _guid('f2deb57f-40fa-4764-aa33-ed4f2d1ff669')
_ALIGN = _guid('322de230-9eeb-43bd-ab7a-ff412251541d')
_BYTE_RATE = _guid('1aab75c8-cfef-451c-ab95-ac034b8e1731')
_VIDEO, _AUDIO = (_format(int.from_bytes(code, 'little')) for code in (b'vids', b'auds'))
_H264 = _format(int.from_bytes(b'H264', 'little'))
_RGB32, _PCM, _FLOAT, _MP3, _AAC = (_format(code) for code in (22, 1, 3, 0x55, 0x1610))
_VIDEO_STREAM, _AUDIO_STREAM = 0xfffffffc, 0xfffffffd
_ALL_STREAMS, _MEDIA_SOURCE = 0xfffffffe, 0xffffffff
_MIME = {'mp4': 'video/mp4', 'm4a': 'audio/mp4', 'mp3': 'audio/mpeg', 'wav': 'audio/wav'}
_NATIVE_AUDIO = {'mp4': (bytes(_AAC),), 'm4a': (bytes(_AAC),), 'mp3': (bytes(_MP3),),
                 'wav': (bytes(_PCM), bytes(_FLOAT))}


def _check(hr, action):
    if hr < 0:
        raise MediaFoundationError(f'{action} (0x{hr & 0xffffffff:08x})')


def _export(dll, name, returns, *args):
    function = getattr(dll, name)
    function.argtypes, function.restype = args, returns
    return function


@lru_cache(maxsize=16)
def _prototype(returns, args):
    return C.WINFUNCTYPE(returns, P, *args)


def _call(obj, slot, returns, args, *values):
    # Each slot below is from the Windows SDK's named interface Vtbl, including
    # its inherited entries. Cache prototypes, not addresses or COM objects.
    vtable = C.cast(obj, C.POINTER(C.POINTER(P))).contents
    return _prototype(returns, args)(vtable[slot])(obj, *values)


def _method(obj, slot, action, args, *values):
    _check(_call(obj, slot, HR, args, *values), action)


def _release(obj):
    if obj:
        _call(obj, 2, U32, ())  # IUnknown::Release


@contextmanager
def _out():
    """Own a possibly unset COM out-parameter, including on native failure."""
    obj = P()
    try:
        yield obj
    finally:
        _release(obj)


def _optional_attribute(obj, slot, key, ctype, default=None):
    result = ctype()
    hr = _call(obj, slot, HR, (PG, C.POINTER(ctype)), B(key), B(result))
    if (hr & 0xffffffff) == 0xc00d36e6 and default is not None:  # MF_E_ATTRIBUTENOTFOUND
        return default
    _check(hr, 'Read media type')
    return result if ctype == GUID else result.value


def _set_type(obj, key, value):
    _method(obj, 24, 'Set media subtype', (PG, PG), B(key), B(value))


def _set_int(obj, key, value):
    _method(obj, 21, 'Set media attribute', (PG, U32), B(key), value)


class _Native:
    def __init__(self):
        if not hasattr(C, 'WinDLL'):
            raise MediaFoundationError('Windows Media Foundation is unavailable')
        # LOAD_LIBRARY_SEARCH_SYSTEM32: no DLL discovery relative to a working
        # directory, media path, or PATH entry.
        try:
            ole, mfplat, mfreadwrite, shlwapi = (
                C.WinDLL(name, winmode=0x800) for name in
                ('ole32.dll', 'mfplat.dll', 'mfreadwrite.dll', 'shlwapi.dll'))
            self.com_init = _export(ole, 'CoInitializeEx', HR, P, U32)
            self.com_close = _export(ole, 'CoUninitialize', None)
            self.variant_clear = _export(ole, 'PropVariantClear', HR, PV)
            self.startup = _export(mfplat, 'MFStartup', HR, U32, U32)
            self.shutdown = _export(mfplat, 'MFShutdown', HR)
            self.attrs = _export(mfplat, 'MFCreateAttributes', HR, PP, U32)
            self.media_type = _export(mfplat, 'MFCreateMediaType', HR, PP)
            self.stride = _export(mfplat, 'MFGetStrideForBitmapInfoHeader', HR, U32, U32, C.POINTER(I32))
            self.stream = _export(shlwapi, 'SHCreateMemStream', P, C.c_char_p, U32)
            self.byte_stream = _export(mfplat, 'MFCreateMFByteStreamOnStream', HR, P, PP)
            self.source_reader = _export(mfreadwrite, 'MFCreateSourceReaderFromByteStream', HR, P, P, PP)
        except (OSError, AttributeError):
            raise MediaFoundationError('Windows Media Foundation is unavailable') from None


def _matches_kind(data, kind):
    if kind in ('mp4', 'm4a'):
        return len(data) >= 16 and data[4:8] == b'ftyp'
    if kind == 'wav':
        return data[:4] in (b'RIFF', b'RF64', b'BW64') and data[8:12] == b'WAVE'
    return (data.startswith(b'ID3') or (len(data) >= 4 and data[0] == 0xff
            and data[1] & 0xe6 == 0xe2))  # sync bits and Layer III


def _dimensions(media_type):
    size = _optional_attribute(media_type, 8, _SIZE, U64)
    width, height = size >> 32, size & 0xffffffff
    if width < 1 or height < 1 or width * height > MAX_PIXELS:
        raise MediaFoundationError('Video surface exceeds the decoded size limit')
    return width, height


def _visible_origin(media_type, coded, visible):
    # MFVideoArea: two MFOffset values (WORD fraction and SHORT integer),
    # followed by two signed LONGs in SIZE. A fractional crop needs scaling,
    # which this bridge deliberately doesn't perform.
    blob = (C.c_uint8 * 16)()
    size = U32()
    hr = _call(media_type, 15, HR, (PG, C.POINTER(C.c_uint8), U32, C.POINTER(U32)),
               B(_APERTURE), blob, len(blob), B(size))  # IMFAttributes::GetBlob
    if (hr & 0xffffffff) == 0xc00d36e6 and coded == visible:
        return 0, 0
    _check(hr, 'Read video aperture')
    x_frac, x, y_frac, y, width, height = unpack('<HhHhii', blob)
    if (size.value != len(blob) or x_frac or y_frac or (width, height) != visible
            or not (0 <= x <= coded[0] - width and 0 <= y <= coded[1] - height)):
        raise MediaFoundationError('Invalid decoded video aperture')
    return x, y


class Reader:
    """An open source and its metadata; exhaust or close each modal iterator before the next."""

    def __init__(self, data: bytes, kind: str, *, single_use=False):
        if (not isinstance(data, bytes) or not 0 < len(data) <= 0xffffffff
                or not isinstance(kind, str) or kind not in _MIME or not _matches_kind(data, kind)):
            raise MediaFoundationError('Unsupported in-memory media input')
        self._data, self._kind = data, kind
        self._single_use = single_use
        self._reader, self._thread = P(), None
        self._iterating = False
        self.width = self.height = self.fps = self.duration = 0
        self.has_audio = False

    def __enter__(self):
        if self._data is None:
            raise MediaFoundationError('Single-use reader cannot be reopened')
        if self._thread is not None or self._iterating:
            raise MediaFoundationError('Reader is already open')
        self._native = api = _Native()
        self._com = self._mf = False
        self._thread = get_ident()
        try:
            # CoInitializeEx(S_OK/S_FALSE) requires matching CoUninitialize.
            _check(api.com_init(None, 0), 'Initialize COM')  # COINIT_MULTITHREADED
            self._com = True
            # MFSTARTUP_NOSOCKET: no network initialization is required.
            _check(api.startup(0x00020070, 1), 'Start Media Foundation')
            self._mf = True
            self._open()
            self._read_metadata()
        except BaseException:
            self._close()
            raise
        return self

    def __exit__(self, *_exception):
        self._require_open()
        self._close()

    def _close(self):
        try:
            _release(self._reader)
        finally:
            self._reader = P()
            try:
                if self._mf:
                    self._native.shutdown()
            finally:
                if self._com:
                    self._native.com_close()
                self._thread = None

    def _require_open(self):
        if self._thread != get_ident() or not self._reader:
            raise MediaFoundationError('Reader must be open on this thread')

    def _open(self):
        api = self._native
        with _out() as memory, _out() as stream, _out() as attrs, _out() as stream_attrs:
            memory.value = api.stream(self._data, len(self._data))
            if not memory:
                raise MediaFoundationError('Create media memory stream')
            if self._single_use:
                self._data = None  # SHCreateMemStream copies its initialization buffer.
            _check(api.byte_stream(memory, B(stream)), 'Create media byte stream')
            _method(stream, 0, 'Get media byte stream attributes', (PG, PP), B(_ATTRIBUTES), B(stream_attrs))
            _method(stream_attrs, 25, 'Set media byte stream type', (PG, W), B(_CONTENT_TYPE), _MIME[self._kind])
            _check(api.attrs(B(attrs), 2), 'Create source reader attributes')
            _set_int(attrs, _DISABLE_DXVA, 1)
            if self._kind == 'mp4':
                _set_int(attrs, _VIDEO_PROCESSING, 1)  # CPU conversion to RGB32
            _check(api.source_reader(stream, attrs, B(self._reader)), 'Open media byte stream')

    @contextmanager
    def _native_type(self, stream, *, optional=False):
        with _out() as media_type:
            hr = _call(self._reader, 5, HR, (U32, U32, PP), stream, 0, B(media_type))
            if optional and (hr & 0xffffffff) == 0xc00d36b3:  # MF_E_INVALIDSTREAMNUMBER
                yield None
                return
            _check(hr, 'Read native media type')
            yield media_type

    def _read_metadata(self):
        value = _PropVariant()
        try:
            _method(self._reader, 12, 'Read media duration', (U32, PG, PV), _MEDIA_SOURCE, B(_DURATION), B(value))
            if value.vt != 21 or value.value.unsigned >= 1 << 63:  # VT_UI8
                raise MediaFoundationError('Invalid media duration')
            self.duration = value.value.unsigned / TICKS
        finally:
            self._native.variant_clear(B(value))
        if self._kind == 'mp4':
            with self._native_type(_VIDEO_STREAM) as media_type:
                if bytes(_optional_attribute(media_type, 10, _SUBTYPE, GUID)) != bytes(_H264):
                    raise MediaFoundationError('Expected H.264 video in MP4')
                self.width, self.height = _dimensions(media_type)
                ratio = _optional_attribute(media_type, 8, _FRAMERATE, U64, 0)
                num, den = ratio >> 32, ratio & 0xffffffff
                self.fps = num / den if den else 0
        self._audio_rate = self._audio_channels = 0
        if self._kind == 'm4a':
            # Inspect the actual stream list, not only the first-audio alias.
            # At this point the container preflight has already required one track.
            with self._native_type(0) as media_type, self._native_type(1, optional=True) as extra:
                if extra is not None or bytes(_optional_attribute(media_type, 10, _MAJOR, GUID)) != bytes(_AUDIO):
                    raise MediaFoundationError('Expected one native audio stream')
        with self._native_type(_AUDIO_STREAM, optional=self._kind == 'mp4') as media_type:
            self.has_audio = media_type is not None
            if self.has_audio:
                subtype = _optional_attribute(media_type, 10, _SUBTYPE, GUID)
                if bytes(subtype) not in _NATIVE_AUDIO[self._kind]:
                    raise MediaFoundationError('Unexpected audio stream type')
                self._audio_rate = _optional_attribute(media_type, 7, _RATE, U32)
                self._audio_channels = _optional_attribute(media_type, 7, _CHANNELS, U32)
                if not (1 <= self._audio_rate <= 384_000 and 1 <= self._audio_channels <= 32):
                    raise MediaFoundationError('Unsupported audio stream layout')

    def _configure(self, stream):
        _method(self._reader, 4, 'Deselect media streams', (U32, I32), _ALL_STREAMS, 0)
        _method(self._reader, 4, 'Select media stream', (U32, I32), stream, 1)
        with _out() as media_type:
            _check(self._native.media_type(B(media_type)), 'Create media type')
            if stream == _VIDEO_STREAM:
                _set_type(media_type, _MAJOR, _VIDEO)
                _set_type(media_type, _SUBTYPE, _RGB32)
            else:
                # Negotiate PCM16 at source rate and channel count. Downmix in
                # Python: the AAC/MP3 decoders need not support changing layout.
                _set_type(media_type, _MAJOR, _AUDIO)
                _set_type(media_type, _SUBTYPE, _PCM)
                _set_int(media_type, _RATE, self._audio_rate)
                _set_int(media_type, _CHANNELS, self._audio_channels)
                _set_int(media_type, _BITS, 16)
                _set_int(media_type, _ALIGN, self._audio_channels * 2)
                _set_int(media_type, _BYTE_RATE, self._audio_rate * self._audio_channels * 2)
            _method(self._reader, 7, 'Set decoded media type', (U32, C.POINTER(U32), P), stream, None, media_type)
        return self._layout(stream)

    def _layout(self, stream):
        with _out() as media_type:
            _method(self._reader, 6, 'Read decoded media type', (U32, PP), stream, B(media_type))
            subtype = _optional_attribute(media_type, 10, _SUBTYPE, GUID)
            if stream == _VIDEO_STREAM:
                if bytes(subtype) != bytes(_RGB32):
                    raise MediaFoundationError('Decoded video layout changed')
                coded = _dimensions(media_type)
                x, y = _visible_origin(media_type, coded, (self.width, self.height))
                value = _optional_attribute(media_type, 7, _STRIDE, U32, 0)
                stride = I32(value)
                if not value:
                    _check(self._native.stride(22, coded[0], B(stride)), 'Calculate RGB32 stride')
                if not coded[0] * 4 <= abs(stride.value) <= MAX_BUFFER // coded[1]:
                    raise MediaFoundationError('Invalid decoded video stride')
                return (*coded, x, y, stride.value)
            expected = ((_RATE, self._audio_rate), (_CHANNELS, self._audio_channels),
                        (_BITS, 16), (_ALIGN, self._audio_channels * 2))
            if bytes(subtype) != bytes(_PCM) or any(
                    _optional_attribute(media_type, 7, key, U32) != number for key, number in expected):
                raise MediaFoundationError('Decoded audio layout changed')
            return self._audio_channels

    def _seek(self, start_seconds):
        if (type(start_seconds) not in (int, float) or start_seconds < 0 or
                (isinstance(start_seconds, float) and not math.isfinite(start_seconds))):
            raise MediaFoundationError('Invalid media seek time')
        # Seek earlier for sample overlap, MP3 bit reservoir, AAC preroll and
        # keyframe selection. The caller chooses its final frame/sample bounds.
        # MP4 seeks use the raw track clock, which can exceed movie duration
        # when a presentation edit skips an initial part of the media track.
        if self._kind != 'mp4':
            start_seconds = min(start_seconds, self.duration)
        seek_seconds = max(0, start_seconds - 1)
        if seek_seconds > ((1 << 63) - 1) // TICKS:
            raise MediaFoundationError('Media seek time exceeds the native range')
        value = _PropVariant()
        value.vt = 20  # VT_I8
        value.value.signed = int(seek_seconds * TICKS)
        _method(self._reader, 8, 'Seek media', (PG, PV), B(_NULL_GUID), B(value))
        return value.value.signed

    def images(self, start_seconds, *, box=None):
        """Yield sequential (native PTS seconds, RGB image), with optional preroll."""
        self._require_open()
        if self._kind == 'mp4':
            if box is None:
                box = (0, 0, self.width, self.height)
            if not (isinstance(box, tuple) and len(box) == 4 and all(type(v) is int for v in box)
                    and 0 <= box[0] < box[2] <= self.width and 0 <= box[1] < box[3] <= self.height):
                raise MediaFoundationError('Invalid visible crop')
            yield from self._samples(_VIDEO_STREAM, start_seconds, box=box)

    def audio(self, start_seconds):
        """Yield (native PTS seconds, PCM16LE mono, source sample rate)."""
        self._require_open()
        if self.has_audio:
            for pts, pcm in self._samples(_AUDIO_STREAM, start_seconds):
                yield pts, pcm, self._audio_rate

    def original_aac(self, rate, channels):
        """Decode every M4A sample from the beginning, retaining source layout."""
        self._require_open()
        if self._kind != 'm4a' or (rate, channels) != (self._audio_rate, self._audio_channels):
            raise MediaFoundationError('Unexpected AAC source layout')
        yield from self._samples(_AUDIO_STREAM, None, original_aac=True)

    def _samples(self, stream, start_seconds, *, original_aac=False, box=None):
        if self._iterating:
            raise MediaFoundationError('Media iterators must be used sequentially')
        self._iterating = True
        try:
            layout = self._configure(stream)
            position = 0 if start_seconds is None else self._seek(start_seconds)
            previous = None
            while True:
                self._require_open()
                timestamp, flags, decoded = I64(), U32(), None
                with _out() as sample:
                    _method(self._reader, 9, 'Decode media sample', (U32, U32, C.POINTER(U32), C.POINTER(U32),
                            C.POINTER(I64), PP), stream, 0, None, B(flags), B(timestamp), B(sample))
                    if flags.value & 1:  # MF_SOURCE_READERF_ERROR
                        raise MediaFoundationError('Decode media sample')
                    if self._kind == 'm4a':
                        # New stream, native type change, stream tick, or a
                        # decoded type change after the initial notification.
                        if flags.value & 0x54 or (previous is not None and flags.value & 0x20):
                            raise MediaFoundationError('Unexpected discontinuity in AAC stream')
                    if flags.value & 0x30:  # native/current type changed (including initial notification)
                        current = self._layout(stream)
                        if previous is not None and layout != current:
                            raise MediaFoundationError('Decoded media layout changed')
                        # The decoder may negotiate a padded coded surface on
                        # startup. _layout has checked that the visible crop
                        # still equals the original presentation dimensions.
                        layout = current
                    if sample:
                        with _out() as buffer:
                            _method(sample, 41, 'Get decoded sample buffer', (PP,), B(buffer))
                            if stream == _VIDEO_STREAM:
                                decoded = self._rgb(buffer, layout, box)
                            else:
                                raw = _bytes(buffer)
                                if raw:
                                    decoded = raw if original_aac else _mono(raw, layout)
                if decoded is not None:
                    if previous is not None and timestamp.value < previous:
                        raise MediaFoundationError('Decoded media timestamps are out of order')
                    previous = timestamp.value
                    yield timestamp.value / TICKS, decoded
                if flags.value & 2:  # MF_SOURCE_READERF_ENDOFSTREAM
                    if previous is None and position == 0:
                        raise MediaFoundationError('No decodable samples in the media stream')
                    break
        finally:
            self._iterating = False

    def _rgb(self, buffer, layout, box):
        coded_width, coded_height, x, y, stride = layout
        with _out() as surface:
            hr = _call(buffer, 0, HR, (PG, PP), B(_BUFFER2D2), B(surface))
            if hr >= 0:
                # Prefer actual pitch when the buffer exposes it; standard Lock
                # on a 2D buffer instead exposes a contiguous representation.
                top, base, pitch, length = P(), P(), I32(), U32()
                _method(surface, 10, 'Lock video surface', (U32, PP, C.POINTER(I32), PP, C.POINTER(U32)),
                        1, B(top), B(pitch), B(base), B(length))
                try:
                    if not top or not base:
                        raise MediaFoundationError('Invalid decoded video surface')
                    first = top.value + y * pitch.value + x * 4
                    last = first + (self.height - 1) * pitch.value
                    start, end = min(first, last), max(first, last) + self.width * 4
                    if not (coded_width * 4 <= abs(pitch.value) and base.value <= start
                            and end <= base.value + length.value and end - start <= MAX_BUFFER):
                        raise MediaFoundationError('Invalid decoded video surface')
                    # Borrow only the checked visible span while locked. Pillow
                    # frombytes copies the requested RGB pixels before unlock.
                    raw = (C.c_ubyte * (end - start)).from_address(start)
                    return self._image(memoryview(raw), pitch.value, box)
                finally:
                    _method(surface, 4, 'Unlock video surface', ())
            if (hr & 0xffffffff) != 0x80004002:  # E_NOINTERFACE
                _check(hr, 'Get video surface')
        raw = _bytes(buffer)
        physical_row = y if stride > 0 else coded_height - (y + self.height)
        offset = physical_row * abs(stride) + x * 4
        return self._image(memoryview(raw)[offset:], stride, box)

    def _image(self, raw, stride, box):
        pitch = abs(stride)
        if len(raw) < (self.height - 1) * pitch + self.width * 4:
            raise MediaFoundationError('Truncated decoded video surface')
        left, top, right, bottom = box
        offset = (top if stride > 0 else self.height - bottom) * pitch + left * 4
        return Image.frombytes('RGB', (right - left, bottom - top), raw[offset:], 'raw',
                               'BGRX', pitch, 1 if stride > 0 else -1)


def _bytes(buffer):
    address, length = P(), U32()
    # IMFMediaBuffer::Lock(p, max_length = NULL, current_length)
    _method(buffer, 3, 'Lock decoded buffer', (PP, C.POINTER(U32), C.POINTER(U32)), B(address), None, B(length))
    try:
        if length.value > MAX_BUFFER or (length.value and not address):
            raise MediaFoundationError('Decoded buffer exceeds the size limit')
        return C.string_at(address, length.value) if length.value else b''
    finally:
        _method(buffer, 4, 'Unlock decoded buffer', ())


def _mono(raw, channels):
    if len(raw) % (channels * 2):
        raise MediaFoundationError('Truncated decoded audio sample')
    if channels == 1:
        return raw
    # Windows is little endian. Average the signed samples without clipping;
    # preserve one output sample per original sample frame.
    samples = memoryview(raw).cast('h')
    return array('h', (sum(samples[i:i + channels]) // channels
                       for i in range(0, len(samples), channels))).tobytes()
