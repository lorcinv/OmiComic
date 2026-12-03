
import hashlib
import json
import pathlib
import plistlib
import shutil
import struct
import subprocess
import sys
import zipfile

REPO = 'lorcinv/OmiComic'
SHA = '7b7372e11922cbcea1a2139cc1993b78c9adae45'
VERSION = '1.2.11'
arch, run_id, dest, *workflow = sys.argv[1:]
workflow_sha = workflow[0] if workflow else SHA
dest = pathlib.Path(dest)
stage = pathlib.Path(__file__).resolve().parent / 'mac-artifacts'
stage.mkdir(exist_ok=True)


def github(endpoint):
    return json.loads(subprocess.check_output(['gh', 'api', f'repos/{REPO}/{endpoint}']))


def digest(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def unique_ending(archive, suffix):
    matches = [name for name in archive.namelist() if name.endswith(suffix)]
    assert len(matches) == 1, (suffix, matches)
    return matches[0]


jobs = github(f'actions/runs/{run_id}/jobs')
assert any(job['name'].endswith(f', {arch})') and job['conclusion'] == 'success'
           and job['head_sha'] == workflow_sha for job in jobs['jobs']), (arch, run_id)

artifacts = github(f'actions/runs/{run_id}/artifacts')['artifacts']
matching = [entry for entry in artifacts if entry['name'] == f'OmiComic-mac-{arch}'
            and not entry['expired'] and entry['workflow_run']['head_sha'] == workflow_sha
            and str(entry['workflow_run']['id']) == run_id]
assert len(matching) == 1, [(item['id'], item['name']) for item in matching]
artifact = matching[0]
artifact_path = stage / f"{arch}-{artifact['id']}.zip"
expected_digest = artifact['digest'].removeprefix('sha256:')
if not artifact_path.exists() or digest(artifact_path) != expected_digest:
    partial = artifact_path.with_suffix('.partial')
    print(f"Downloading {arch} artifact {artifact['id']} ({artifact['size_in_bytes']} bytes).", flush=True)
    with partial.open('wb') as stream:
        subprocess.run(
            ['gh', 'api', f"repos/{REPO}/actions/artifacts/{artifact['id']}/zip"],
            stdout=stream, check=True, timeout=240,
        )
    assert digest(partial) == expected_digest, 'Actions archive hash mismatch'
    partial.replace(artifact_path)
assert artifact_path.stat().st_size == artifact['size_in_bytes']

file_name = f'OmiComic-{VERSION}-mac-{arch}.zip'
package = stage / file_name
with zipfile.ZipFile(artifact_path) as archive:
    if workflow_sha != SHA:
        member = unique_ending(archive, 'apple-desktop/source-revision.txt')
        assert archive.read(member).decode('ascii').strip() == SHA, 'Alternate workflow built a different source revision'
    result = json.loads(archive.read(unique_ending(archive, 'apple-desktop/result.json')))
    info = result['info']
    assert (info['version'], info['platform'], info['arch']) == (VERSION, 'darwin', arch), info
    assert result['pdf'] and result['reopened'] and result['archives'] == 4
    assert len(result['animations']) == 12 and result['largeAnimations']
    member = unique_ending(archive, file_name)
    with archive.open(member) as source, package.open('wb') as output:
        shutil.copyfileobj(source, output)

with zipfile.ZipFile(package) as archive:
    plist = plistlib.loads(archive.read(unique_ending(archive, 'OmiComic.app/Contents/Info.plist')))
    assert plist['CFBundleShortVersionString'] == VERSION, plist['CFBundleShortVersionString']
    executable = unique_ending(archive, 'OmiComic.app/Contents/MacOS/OmiComic')
    with archive.open(executable) as stream:
        magic, cpu = struct.unpack('<II', stream.read(8))
    assert magic == 0xFEEDFACF and cpu == {'arm64': 0x0100000C, 'x64': 0x01000007}[arch], (magic, cpu)
    assert archive.testzip() is None

delivery = dest / file_name
shutil.copyfile(package, delivery)
print(json.dumps({'run': run_id, 'artifact': artifact['id'], 'arch': arch, 'info': info,
                  'size': delivery.stat().st_size, 'sha256': digest(delivery)}))
