"""Rebuild the installable ZIP from the public, uncompiled plugin tree."""
import hashlib
import io
import json
from pathlib import Path
import re
import zipfile


def build(root):
    plugin = root / 'astra-native-media'
    manifest = json.loads((plugin / 'package.json').read_text(encoding='utf-8'))
    version = manifest['version']
    # A single approved alpha build, not a general prerelease pattern.
    approved = version == '0.3.0-alpha.3' or re.fullmatch(r'\d+\.\d+\.\d+', version)
    if not approved or manifest['license'] != 'MIT':
        raise ValueError('Expected an approved MIT release')
    files = ['package.json', *manifest['files']]
    actual = {f.relative_to(plugin).as_posix() for f in plugin.rglob('*') if f.is_file()}
    if len(files) != 24 or len(actual) != 24 or set(files) != actual:
        raise ValueError('Unexpected plugin tree; use a clean checkout')
    if any(f.is_symlink() for f in [plugin, *plugin.rglob('*')]):
        raise ValueError('Links are not included in releases')
    if (plugin / 'LICENSE').read_bytes() != (root / 'LICENSE').read_bytes():
        raise ValueError('License mismatch')
    # Keep the upstream packer order: entry resources, notices, then shared modules.
    order = [f for f in files if f not in ('LICENSE', 'NOTICE.txt') and not f.startswith('src/')]
    order += ['LICENSE', 'NOTICE.txt'] + [f for f in files if f.startswith('src/')]
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w') as archive:
        for name in order:
            entry = zipfile.ZipInfo(f'{plugin.name}/{name}', (1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, (plugin / name).read_bytes(), zipfile.ZIP_DEFLATED, 9)
    data = buffer.getvalue()
    digest = hashlib.sha256(data).hexdigest()
    if f'`{digest}`' not in (root / 'RELEASE.md').read_text(encoding='utf-8'):
        raise ValueError('Archive differs from the reviewed build; check line endings and zlib version')
    dist = root / 'dist'
    dist.mkdir(exist_ok=True)
    name = f'astra-native-media-{version}-win-x64.zip'
    with (dist / name).open('xb') as output:
        output.write(data)
    with (dist / (name + '.sha256')).open('xb') as output:
        output.write(f'{digest}  {name}\n'.encode('ascii'))
    print(digest, name)


if __name__ == '__main__':
    build(Path(__file__).resolve().parents[1])
