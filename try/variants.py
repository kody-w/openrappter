import re,sys
d=sys.argv[1]; b=open(d+"/set.pdf","rb").read()
def objs(b):
    out={}; tables=[]; at=int(re.findall(rb"startxref\s+(\d+)",b)[-1]); 
    while at is not None:
        t=b[at:]; m=re.search(rb"trailer(.*?)startxref",t,re.S); rows=t[4:m.start()].split(b"\n"); n=0; tables.append(m.group(1))
        i=0; w=t[4:m.start()].split(); k=0
        while k<len(w):
            f,c=int(w[k]),int(w[k+1]); k+=2
            for j in range(c):
                if w[k+2]==b"n": out.setdefault(f+j,int(w[k]))
                k+=3
        p=re.search(rb"/Prev (\d+)",m.group(1)); at=int(p.group(1)) if p else None
    return out,tables
def body(b,o):   # the words between obj and endobj, streams by their length
    m=re.match(rb"\s*\d+ \d+ obj",b[o:]); s=o+m.end(); e=b.index(b"endobj",s); return b[s:e]
o,t=objs(b); O={n:body(b,a) for n,a in o.items()}
def full(O,name):
    out=bytearray(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n"); at={}
    for n in sorted(O): at[n]=len(out); out+=b"%d 0 obj"%n+O[n]+b"endobj\n"
    x=len(out); size=max(O)+1; out+=b"xref\n0 %d\n0000000000 65535 f \n"%size
    for n in range(1,size): out+=b"%010d 00000 n \n"%at[n] if n in at else b"0000000000 65535 f \n"
    root=re.search(rb"/Root (\d+)",t[0]).group(1); out+=b"trailer\n<</Size %d/Root %s 0 R>>\nstartxref\n%d\n%%%%EOF\n"%(size,root,x); open(d+"/"+name,"wb").write(out)
tick=[n for n,x in O.items() if b"/T (c1)" in x][0]
full(O,"full.pdf")
# the same update, its table with the free line first
open(d+"/free.pdf","wb").write(b[:b.rindex(b"xref\n%d 1"%tick)]+b[b.rindex(b"xref\n%d 1"%tick):].replace(b"xref\n",b"xref\n0 1\n0000000000 65535 f \n",1))
P=dict(O); m=re.search(rb"/AP (\d+) 0 R",O[tick])
if m: P[tick]=O[tick].replace(m.group(0),b"/AP "+O[int(m.group(1))].strip()); full(P,"direct.pdf")
Q=dict(P); Q[tick]=re.sub(rb"/V /Mine\s",b"",P[tick]); full(Q,"no-value.pdf")
R=dict(P); R[tick]=re.sub(rb"/DA \([^)]*\)\s",b"",P[tick]); full(R,"no-da.pdf")
print(O[tick]); 
if m: print(O[int(m.group(1))])
