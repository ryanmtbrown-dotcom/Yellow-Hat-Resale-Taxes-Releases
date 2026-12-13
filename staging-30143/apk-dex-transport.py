"""Release transport only: normalize precompressed DEX for efficient delta.
The publishing workflow verifies byte-exact reconstructed SHA and signature."""
import json,pathlib,re,struct,sys,zipfile,zlib

def paths(*names):
    return [pathlib.Path(n) for n in names]

def expand(src,dest,meta):
    template=bytearray(src.read_bytes())
    entries=[]
    with zipfile.ZipFile(src) as archive:
        for row in sorted(archive.infolist(),key=lambda r:r.header_offset):
            if not re.fullmatch(r'classes(?:[0-9]+)?\.dex',row.filename):
                continue
            assert row.compress_type==zipfile.ZIP_DEFLATED
            offset=row.header_offset
            assert template[offset:offset+4]==b'PK\x03\x04'
            a,b=struct.unpack_from('<HH',template,offset+26)
            start=offset+30+a+b
            raw=archive.read(row)
            compressor=zlib.compressobj(6,zlib.DEFLATED,-15)
            compressed=compressor.compress(raw)+compressor.flush()
            assert template[start:start+row.compress_size]==compressed
            entries.append((start,len(compressed),len(raw)))
            template[start:start+len(compressed)]=bytes(len(compressed))
            template.extend(raw)
    assert entries
    dest.write_bytes(template)
    if meta:
        meta.write_text(json.dumps({'length':src.stat().st_size,'entries':entries})+'\n')

def restore(expanded,dest,meta):
    source=expanded.read_bytes()
    fields=json.loads(meta.read_text())
    template=bytearray(source[:fields['length']])
    p=fields['length']
    for offset,size,rawsize in fields['entries']:
        assert all(type(n)==int and n>0 for n in (offset,size,rawsize))
        assert offset+size<=len(template) and p+rawsize<=len(source)
        assert template[offset:offset+size]==bytes(size)
        compressor=zlib.compressobj(6,zlib.DEFLATED,-15)
        compressed=compressor.compress(source[p:p+rawsize])+compressor.flush()
        assert len(compressed)==size
        template[offset:offset+size]=compressed
        p+=rawsize
    assert p==len(source)
    dest.write_bytes(template)

mode,*args=sys.argv[1:]
if mode=='expand':
    src,dest,*meta=paths(*args)
    expand(src,dest,meta[0] if meta else None)
elif mode=='restore':
    restore(*paths(*args))
else:
    raise ValueError('Expected expand or restore')
