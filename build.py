"""Build the portable zipapp and release archive from local source."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import re
import zipapp

base=Path(__file__).resolve().parent
src=base/"src"
dist=base/"build"
dist.mkdir(exist_ok=True)
files={"__main__.py","cinematic.py","clipio.py","logo.gray","provider.py",
       "scope_context.py","scope_profile.py","termio.py","workbench.py"}
app=dist/"scopecode.pyz"
zipapp.create_archive(src,app,filter=lambda path: path.as_posix() in files,compressed=True)
with ZipFile(app) as z:
    if set(z.namelist())!=files or z.testzip() is not None:
        raise RuntimeError("Zipapp contents fail verification.")
version=re.search(r'^VERSION = "([0-9.]+)"$',(src/"__main__.py").read_text(),re.M)[1]
release=dist/f"Scope-Code-{version}.zip"
with ZipFile(release,"w",ZIP_DEFLATED) as z:
    for f in sorted(files):
        z.write(src/f,"src/"+f)
    for f in ("README.md","build.py","install.py","tests/test_cli.py","tests/test_workbench.py"):
        z.write(base/f,f)
    for name in ("scopecode.pyz","build/scopecode.pyz"):
        z.write(app,name)
with ZipFile(release) as z:
    if z.testzip() is not None:
        raise RuntimeError("Release failed checksum verification.")
print(release.name)
