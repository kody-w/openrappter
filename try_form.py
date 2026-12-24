import sys
p="BT /F 11 Tf 50 700 Td (Full name) Tj 0 -40 Td (I rent) Tj ET"
o=["<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[6 0 R 7 0 R]/DR<</Font<</F 5 0 R>>>>/DA(/F 11 Tf 0 g)>>>>","<</Type/Pages/Kids[3 0 R]/Count 1>>","<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>/Annots[6 0 R 7 0 R]>>",f"<</Length {len(p)}>>stream\n{p}\nendstream","<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
"<</Type/Annot/Subtype/Widget/T(f1)/Rect[200 696 400 712]/F 4/P 3 0 R/DA(/F 11 Tf 0 g)/FT/Tx>>","<</Type/Annot/Subtype/Widget/T(c1)/Rect[120 656 134 672]/F 4/P 3 0 R/FT/Btn/AS/Off/V/Off/AP<</N<</Mine 8 0 R/Off 9 0 R>>>>>>","<</Type/XObject/Subtype/Form/BBox[0 0 14 14]/Length 0>>stream\n\nendstream","<</Type/XObject/Subtype/Form/BBox[0 0 14 14]/Length 0>>stream\n\nendstream"]
s="%PDF-1.4\n"; at=[]
for n,x in enumerate(o): at.append(len(s)); s+=f"{n+1} 0 obj{x}endobj\n"
x=len(s); s+=f"xref\n0 {len(o)+1}\n0000000000 65535 f \n"+"".join(f"{a:010} 00000 n \n" for a in at)+f"trailer<</Size {len(o)+1}/Root 1 0 R>>\nstartxref\n{x}\n%%EOF"
open(sys.argv[1],"w").write(s)
