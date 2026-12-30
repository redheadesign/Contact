"""Extract only HeroUI Pro's prebuilt browser modules from the private local kit."""
from pathlib import Path, PurePosixPath
import json, sys, zipfile

src = Path(sys.argv[1]) if len(sys.argv)>1 else Path.home() / "Downloads/Telegram Desktop/hero-pro.zip"
root = Path(__file__).resolve().parents[1] / "vendor/heroui-pro"
prefix = 'hero-pro/pro-components/node_modules/@heroui-pro/react/'
with zipfile.ZipFile(src) as z:
    info = json.loads(z.read(prefix+'package.json'))
    assert info['name']=='@heroui-pro/react' and info['version']=='1.0.0-beta.6' and not info.get("scripts")
    for item in z.infolist():
        if not item.filename.startswith(prefix) or item.is_dir():
            continue
        rel = item.filename[len(prefix):]
        if rel not in ('package.json','LICENSE','LICENSE.md','README.md') and not rel.startswith('dist/'):
            continue
        target = (root / PurePosixPath(rel)).resolve()
        if not target.is_relative_to(root.resolve()) or ':' in rel or '\\' in rel:
            raise ValueError('Unsafe file name in kit')
        target.parent.mkdir(parents=True,exist_ok=True)
        target.write_bytes(z.read(item))
print('HeroUI Pro', info['version'], root)
