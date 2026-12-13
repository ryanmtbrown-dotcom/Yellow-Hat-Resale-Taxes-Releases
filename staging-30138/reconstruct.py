from pathlib import Path
from zipfile import ZipFile,ZIP_DEFLATED
from concurrent.futures import ThreadPoolExecutor
import struct,subprocess,sys,zlib

def unpack(prefix, apk, work):
    raw=apk.read_bytes()
    with ZipFile(apk) as z:
        prev=0
        for n, dex in enumerate(('classes.dex','classes2.dex')):
            x=z.getinfo(dex)
            assert x.compress_type==ZIP_DEFLATED
            offset=x.header_offset+30+sum(struct.unpack_from('<HH',raw,x.header_offset+26))
            assert offset>=prev
            (work/(prefix+'segment'+str(n))).write_bytes(raw[prev:offset])
            (work/(prefix+'dex'+str(n))).write_bytes(z.read(x))
            prev=offset+x.compress_size
        (work/(prefix+'segment2')).write_bytes(raw[prev:])

def code(name,work,decode):
    before,after,patch=[str(work/(prefix+name+suffix)) for prefix,suffix in (('before-',''),('after-',''),('','.zst'))]
    subprocess.run(['zstd','-q','-f','--long=25','--patch-from='+before,*(['-d',patch,'-o',after] if decode else ['-13',after,'-o',patch])],check=True)

if __name__=='__main__':
    mode,old,target,work=sys.argv[1:]
    old,target,work=map(Path,(old,target,work))
    work.mkdir(parents=True,exist_ok=True)
    names=['segment0','dex0','segment1','dex1','segment2']
    if mode not in {'make','apply'}:raise SystemExit('Unsupported patch mode')
    unpack('before-',old,work)
    if mode=='make':unpack('after-',target,work)
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(lambda name:code(name,work,mode=='apply'),names))
    if mode=='apply':
        with target.open('wb') as out:
            for name in names:
                raw=(work/('after-'+name)).read_bytes()
                if name.startswith('dex'):
                    comp=zlib.compressobj(6,zlib.DEFLATED,-15)
                    raw=comp.compress(raw)+comp.flush()
                out.write(raw)
