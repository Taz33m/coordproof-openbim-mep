// Small, deterministic IFC4 exports. The same worker reads user files and
// the example. Dimensions are millimetres. Stable IDs link the two dates.
export function example(current) {
  const guid = (id) => "'0CPenvelope" + String(id).padStart(11, '0') + "'";
  const lines = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');",
    "FILE_NAME('Envelope.ifc','2026-01-01T00:00:00',('CoordProof'),('CoordProof'),'CoordProof','CoordProof','');",
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
    '#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);',
    '#2=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);',
    '#3=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);',
    '#4=IFCUNITASSIGNMENT((#1,#2,#3));',
    '#5=IFCCARTESIANPOINT((0.,0.,0.));',
    '#6=IFCDIRECTION((0.,0.,1.));',
    '#7=IFCAXIS2PLACEMENT3D(#5,$,$);',
    '#8=IFCLOCALPLACEMENT($,#7);',
    "#9=IFCGEOMETRICREPRESENTATIONCONTEXT('Model','Model',3,1.E-05,#7,$);",
    '#10=IFCPROJECT(' + guid(10) + ",$,'Envelope detail',$,$,$,$,(#9),#4);",
    "#11=IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.T.),$);",
    '#12=IFCPROPERTYSET(' + guid(12) + ",$,'Pset_WallCommon',$,(#11));",
    '#13=IFCRELDEFINESBYPROPERTIES(' + guid(13) + ',$,$,$,(#30),#12);',
    "#14=IFCMATERIAL('Mineral wool',$,'Insulation');",
    '#15=IFCMATERIALLAYER(#14,' + (current ? 80 : 120) + '.,$,$,$,$,$);',
    "#16=IFCMATERIALLAYERSET((#15,#20),'Facade',$);",
    '#17=IFCRELASSOCIATESMATERIAL(' + guid(17) + ',$,$,$,(#30),#21);',
    "#19=IFCMATERIAL('Concrete',$,$);",
    '#20=IFCMATERIALLAYER(#19,' + (current ? 220 : 180) + '.,$,$,$,$,$);',
    '#21=IFCMATERIALLAYERSETUSAGE(#16,.AXIS2.,.POSITIVE.,-150.,$);',
    "#22=IFCMATERIAL('Steel',$,$);",
    '#23=IFCRELASSOCIATESMATERIAL(' + guid(23) + ',$,$,$,(#70),#22);',
    '#24=IFCRELDEFINESBYPROPERTIES(' + guid(24) + ',$,$,$,(#100),#12);',
    '#25=IFCRELASSOCIATESMATERIAL(' + guid(25) + ',$,$,$,(#100),#21);',
    '#18=IFCRELVOIDSELEMENT(' + guid(18) + ',$,$,$,#30,#40);',
  ];
  function box(id, type, name, x, y, z, width, length, height) {
    lines.push(
      `#${id + 1}=IFCCARTESIANPOINT((${x}.,${y}.,${z}.));`,
      `#${id + 2}=IFCAXIS2PLACEMENT3D(#${id + 1},$,$);`,
      `#${id + 3}=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,${width}.,${length}.);`,
      `#${id + 4}=IFCEXTRUDEDAREASOLID(#${id + 3},#${id + 2},#6,${height}.);`,
      `#${id + 5}=IFCSHAPEREPRESENTATION(#9,'Body','SweptSolid',(#${id + 4}));`,
      `#${id + 6}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${id + 5}));`,
      `#${id}=${type}(${guid(id)},$,'${name}',$,$,#8,#${id + 6},$,$);`,
    );
  }
  box(30, 'IFCWALL', 'Garden facade', 0, 0, 0, 6000, 300, 3200);
  box(40, 'IFCOPENINGELEMENT', 'Supply opening', -1900, 0, 1950, 500, 500, 500);
  box(50, 'IFCDUCTSEGMENT', 'Supply duct', -1900, 0, 2050, 300, 1700, 300);
  box(60, 'IFCDUCTSEGMENT', 'Exhaust duct', current ? 1000 : 400, 0, 1800, 400, 2100, 260);
  box(70, 'IFCBEAM', 'Canopy beam', 2100, 0, 2500, 160, 2350, 240);
  box(80, 'IFCPIPESEGMENT', 'Drain line', -400, current ? 0 : -1500, 550, 100, 1800, 100);
  box(100, 'IFCWALL', 'Facade return', current ? 3770 : 3750, 0, 0, 1500, 300, 3200);
  return [...lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n');
}
