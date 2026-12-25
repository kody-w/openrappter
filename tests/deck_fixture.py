# A made-up presentation, built by hand: master, one layout, slides in another order than their numbers, a table, a picture, notes, sections, a jump, a day that sets itself.
import zipfile,sys,struct,zlib
def make(path):
    A='xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
    H='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'; R='http://schemas.openxmlformats.org/officeDocument/2006/relationships/'; CT='application/vnd.openxmlformats-officedocument.presentationml.'
    rels=lambda *l: H+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+"".join(f'<Relationship Id="rId{i}" Type="{R}{k}" Target="{t}"/>' for i,(k,t) in enumerate(l,1))+'</Relationships>'
    grp='<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
    def sp(i,ph,paras,at=None,rot=''):
        x=f'<a:xfrm><a:off x="{at[0]}" y="{at[1]}"/><a:ext cx="{at[2]}" cy="{at[3]}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' if at else ''
        return f'<p:sp><p:nvSpPr><p:cNvPr id="{i}" name="Box {i}"/><p:cNvSpPr/><p:nvPr>{ph}</p:nvPr></p:nvSpPr><p:spPr>{x}</p:spPr><p:txBody><a:bodyPr>{rot}</a:bodyPr><a:lstStyle/>{paras}</p:txBody></p:sp>'
    P=lambda *runs,ppr='': '<a:p>'+ppr+"".join(r if r.startswith('<') else f'<a:r><a:rPr lang="en-US" dirty="0"/><a:t>{r}</a:t></a:r>' for r in runs)+'<a:endParaRPr lang="en-US"/></a:p>'
    T='<p:ph type="title"/>'; B='<p:ph idx="1"/>'
    BM='<p:ph type="body" idx="1"/>'; NAMED='<p:cSld name="Title and text">'
    AT=(838200,365125,10515600,1325563); AB=(838200,1825625,10515600,4351338)
    tree=lambda s,extra='': f'<p:cSld><p:spTree>{grp}{s}</p:spTree></p:cSld>{extra}'
    slide=lambda s,extra='',at='': H+f'<p:sld {A}{at}>{tree(s,"<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>"+extra)}</p:sld>'
    num=sp(9,'<p:ph type="sldNum" sz="quarter" idx="12"/>','<a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/><a:t>1</a:t></a:fld></a:p>',(8610600,6356350,2743200,365125))
    day=sp(8,'<p:ph type="dt" sz="half" idx="10"/>','<a:p><a:fld id="{5BCAD085-E8A6-8845-BD4E-CB4CCA059FC4}" type="datetime1"><a:rPr lang="en-US"/><a:t>10/1/2026</a:t></a:fld></a:p>',(838200,6356350,2743200,365125))
    cell=lambda w,b='': f'<a:tc{b}><a:txBody><a:bodyPr/><a:lstStyle/>{P(w)}</a:txBody><a:tcPr/></a:tc>'
    row=lambda k,*c: '<a:tr h="370840">'+"".join(map(cell,c))+f'<a:extLst><a:ext uri="{{0D108BD9-81ED-4DB2-BD59-A6C34878D82A}}"><a16:rowId xmlns:a16="http://schemas.microsoft.com/office/drawing/2014/main" val="{k}"/></a:ext></a:extLst></a:tr>'
    table='<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="838200" y="1825625"/><a:ext cx="8000000" cy="1112520"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid><a:gridCol w="4000000"/><a:gridCol w="4000000"/></a:tblGrid>'+row(1,"Who","Brings")+row(2,"Ann","Salad")+row(3,"Bob","Bread")+'</a:tbl></a:graphicData></a:graphic></p:graphicFrame>'
    pic='<p:pic><p:nvPicPr><p:cNvPr id="5" name="Secret"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="6000000" y="2500000"/><a:ext cx="2000000" cy="2000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>'
    bold=lambda w,c: f'<a:r><a:rPr lang="en-US" b="1"><a:solidFill><a:srgbClr val="{c}"/></a:solidFill></a:rPr><a:t>{w}</a:t></a:r>'
    jump='<a:r><a:rPr lang="en-US"><a:hlinkClick r:id="rId2" action="ppaction://hlinksldjump"/></a:rPr><a:t>the money</a:t></a:r>'
    fill=lambda c: f'<a:solidFill><a:schemeClr val="{c}"/></a:solidFill>'
    ln='<a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'; pf='<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'; ef='<a:effectStyle><a:effectLst/></a:effectStyle>'
    f='<a:latin typeface="Helvetica"/><a:ea typeface=""/><a:cs typeface=""/>'
    cl="".join(f'<a:{n}><a:srgbClr val="{v}"/></a:{n}>' for n,v in zip("dk1 lt1 dk2 lt2 accent1 accent2 accent3 accent4 accent5 accent6 hlink folHlink".split(),"1F1F1F FFFFFF 44546A E7E6E6 2E7D5B ED7D31 A5A5A5 FFC000 5B9BD5 70AD47 0563C1 954F72".split()))
    theme=H+f'<a:theme {A.split(" xmlns:r")[0]} name="T"><a:themeElements><a:clrScheme name="C">{cl}</a:clrScheme><a:fontScheme name="F"><a:majorFont>{f}</a:majorFont><a:minorFont>{f}</a:minorFont></a:fontScheme><a:fmtScheme name="S"><a:fillStyleLst>{pf*3}</a:fillStyleLst><a:lnStyleLst>{ln*3}</a:lnStyleLst><a:effectStyleLst>{ef*3}</a:effectStyleLst><a:bgFillStyleLst>{pf*3}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>'
    lv=lambda n,sz,bu: f'<a:lvl{n}pPr marL="{228600*(2*n-1)}" indent="-228600"><a:buFont typeface="Arial"/>{bu}<a:defRPr sz="{sz}">{fill("tx1")}<a:latin typeface="+mn-lt"/></a:defRPr></a:lvl{n}pPr>'
    styles=f'<p:txStyles><p:titleStyle><a:lvl1pPr><a:buNone/><a:defRPr sz="4000">{fill("accent1")}<a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>{lv(1,2800,"<a:buChar char=&quot;•&quot;/>".replace("&quot;",chr(34)))}{lv(2,2400,"<a:buChar char=&quot;•&quot;/>".replace("&quot;",chr(34)))}</p:bodyStyle><p:otherStyle/></p:txStyles>'
    master=H+f'<p:sldMaster {A}><p:cSld><p:bg><p:bgPr>{fill("bg1")}<a:effectLst/></p:bgPr></p:bg><p:spTree>{grp}{sp(2,T,P("Title"),AT)}{sp(3,BM,P("Text"),AB)}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>{styles}</p:sldMaster>'
    layout=H+f'<p:sldLayout {A} type="obj" preserve="1">{tree(sp(2,T,P("Title"))+sp(3,B,P("Text")),"<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>").replace("<p:cSld>",NAMED)}</p:sldLayout>'
    png=b"\x89PNG\r\n\x1a\n"+b"".join(struct.pack(">I",len(d))+t+d+struct.pack(">I",zlib.crc32(t+d)) for t,d in ((b"IHDR",struct.pack(">IIBBBBB",2,2,8,2,0,0,0)),(b"IDAT",zlib.compress(b"\0"+b"\xc0\x30\x30"*2+b"\0"+b"\x30\x30\xc0"*2)),(b"IEND",b"")))
    # shown: 3 (Garden party), 1 (Who brings what), 4 (The money), 2 (What is next)
    files={
     "ppt/slides/slide3.xml":slide(sp(2,T,P("Garden party on ",bold("May 3","C0392B")))+sp(3,B,P("At Ann's, from 4 to 8")+P("Think of ",jump)+P("Bring a chair",ppr='<a:pPr lvl="1"/>'),rot='<a:normAutofit fontScale="70000"/>')+day+num),
     "ppt/slides/slide1.xml":slide(sp(2,T,P("Who brings what"))+table+num),
     "ppt/slides/slide4.xml":slide(sp(2,T,P("The money"))+sp(3,B,P("Costs: $250")+P("Only for us"))+pic+num),
     "ppt/slides/slide2.xml":slide(sp(2,T,P("What is next"))+sp(3,B,P("Ask Bob about the grill")+P("Call the baker"))+num,'<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"/></p:par></p:tnLst></p:timing>'),
     "ppt/slides/_rels/slide3.xml.rels":rels(("slideLayout","../slideLayouts/slideLayout1.xml"),("slide","slide4.xml")),
     "ppt/slides/_rels/slide1.xml.rels":rels(("slideLayout","../slideLayouts/slideLayout1.xml")),
     "ppt/slides/_rels/slide4.xml.rels":rels(("slideLayout","../slideLayouts/slideLayout1.xml"),("image","../media/image1.png"),("notesSlide","../notesSlides/notesSlide1.xml")),
     "ppt/slides/_rels/slide2.xml.rels":rels(("slideLayout","../slideLayouts/slideLayout1.xml")),
     "ppt/media/image1.png":png,
     "ppt/notesSlides/notesSlide1.xml":H+f'<p:notes {A}>{tree(sp(2,BM,P("Do not tell Bob")),"<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>")}</p:notes>',
     "ppt/notesSlides/_rels/notesSlide1.xml.rels":rels(("notesMaster","../notesMasters/notesMaster1.xml"),("slide","../slides/slide4.xml")),
     "ppt/notesMasters/notesMaster1.xml":H+f'<p:notesMaster {A}>{tree("")}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>',
     "ppt/notesMasters/_rels/notesMaster1.xml.rels":rels(("theme","../theme/theme2.xml")),
     "ppt/slideMasters/slideMaster1.xml":master,"ppt/slideMasters/_rels/slideMaster1.xml.rels":rels(("slideLayout","../slideLayouts/slideLayout1.xml"),("theme","../theme/theme1.xml")),
     "ppt/slideLayouts/slideLayout1.xml":layout,"ppt/slideLayouts/_rels/slideLayout1.xml.rels":rels(("slideMaster","../slideMasters/slideMaster1.xml")),
     "ppt/theme/theme1.xml":theme,"ppt/theme/theme2.xml":theme,
     "ppt/presentation.xml":H+f'<p:presentation {A}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId6"/></p:notesMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/><p:sldId id="258" r:id="rId4"/><p:sldId id="259" r:id="rId5"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/><p:extLst><p:ext uri="{{521415D9-36F7-43E2-AB2F-B90AF26B5E84}}"><p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"><p14:section name="All" id="{{11111111-2222-4333-8444-555555555555}}"><p14:sldIdLst><p14:sldId id="256"/><p14:sldId id="257"/></p14:sldIdLst></p14:section><p14:section name="Later" id="{{11111111-2222-4333-8444-666666666666}}"><p14:sldIdLst><p14:sldId id="258"/><p14:sldId id="259"/></p14:sldIdLst></p14:section></p14:sectionLst></p:ext></p:extLst></p:presentation>',
     "ppt/_rels/presentation.xml.rels":rels(("slideMaster","slideMasters/slideMaster1.xml"),("slide","slides/slide3.xml"),("slide","slides/slide1.xml"),("slide","slides/slide4.xml"),("slide","slides/slide2.xml"),("notesMaster","notesMasters/notesMaster1.xml"),("theme","theme/theme1.xml")),
     "docProps/app.xml":H+'<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><TitlesOfParts>The money</TitlesOfParts></Properties>',
     "_rels/.rels":H+f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{R}officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="{R}extended-properties" Target="docProps/app.xml"/></Relationships>'}
    kinds={"slides/":"slide","slideMasters/":"slideMaster","slideLayouts/":"slideLayout","notesSlides/":"notesSlide","notesMasters/":"notesMaster"}
    over="".join(f'<Override PartName="/{n}" ContentType="{CT+kinds[k]}+xml"/>' for n in files for k in kinds if n.startswith("ppt/"+k) and n.endswith(".xml"))
    over+=f'<Override PartName="/ppt/presentation.xml" ContentType="{CT}presentation.main+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'+"".join(f'<Override PartName="/ppt/theme/theme{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' for i in (1,2))
    files={"[Content_Types].xml":H+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>'+over+'</Types>',**files}
    with zipfile.ZipFile(path,"w",zipfile.ZIP_DEFLATED) as z:
        for n,d in files.items(): z.writestr(n,d)
if __name__=="__main__": make(sys.argv[1])
