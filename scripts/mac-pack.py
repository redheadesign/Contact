"""Make a local Mac build kit from the compiled UI, without the private UI kit sources or credentials."""
from pathlib import Path
import zipfile
base=Path(__file__).resolve().parents[1]
entries=['src-tauri/src','src-tauri/capabilities','src-tauri/icons','src-tauri/Cargo.toml','src-tauri/Cargo.lock','src-tauri/build.rs','src-tauri/tauri.conf.json','dist','scripts/tdlib.mjs','scripts/build-mac.command','scripts/mcp-smoke.mjs','docs/MCP.md','README.md']
entries.extend(['src-tauri/update.pub','docs/RELEASE.md'])
import json
version=json.loads((base/'package.json').read_text(encoding="utf-8"))["version"]
target=base/f'artifacts/Contact-{version}-macOS-build.zip'
target.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(target,'w',zipfile.ZIP_DEFLATED) as z:
    for name in entries:
        item=base/name
        if not item.exists(): raise FileNotFoundError(name)
        for file in sorted(item.rglob('*')) if item.is_dir() else [item]:
            if not file.is_file() or file.is_symlink(): continue
            path=file.relative_to(base).as_posix()
            if path.startswith(('src-tauri/icons/ios/', 'src-tauri/icons/android/')): continue
            info=zipfile.ZipInfo('Contact/'+path)
            info.create_system=3
            info.external_attr=(0o100755 if path.endswith('.command') else 0o100644)<<16
            data=file.read_bytes()
            if path.endswith('.command'): data=data.replace(b'\r\n',b'\n')
            z.writestr(info,data,compress_type=zipfile.ZIP_DEFLATED)
with zipfile.ZipFile(target) as z:
    assert z.testzip() is None
    assert not any(n.endswith(('.dll','.exe','.vault','.contact','.dpapi')) for n in z.namelist())
    print(target,len(z.infolist()),'files')
