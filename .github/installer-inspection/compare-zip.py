import hashlib,sys,zipfile

def inventory(name):
    result={}
    with zipfile.ZipFile(name) as archive:
        for item in archive.infolist():
            key=item.filename
            if not item.flag_bits & 0x800:
                try:key=key.encode('cp437').decode('utf8')
                except (UnicodeError,LookupError):pass
            if key.startswith('__MACOSX/') or item.is_dir():continue
            assert key not in result,key
            digest=hashlib.sha256()
            with archive.open(item) as stream:
                for chunk in iter(lambda:stream.read(1024*1024),b''):digest.update(chunk)
            result[key]=(item.file_size,digest.hexdigest(),(item.external_attr>>16)&0o177777)
    return result

before,after=map(inventory,sys.argv[1:])
assert before==after,repr([k for k in before.keys()|after.keys() if before.get(k)!=after.get(k)][:20])
print('Signed payload content, modes and symlink data unchanged:',len(before))
