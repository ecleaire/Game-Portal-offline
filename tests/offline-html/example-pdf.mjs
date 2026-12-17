export function examplePDF(mixed=false) {
  const commands = '0 0.5 1 rg 20 20 160 160 re f';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 5 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 4 0 R >>',
    '<< /Length ' + commands.length + ' >>\nstream\n' + commands + '\nendstream',
  ];
  const red='1 0 0 rg 0 0 200 80 re f';
  objects.push(objects[2].replace('200 200','200 80').replace('4 0 R','6 0 R'),
    '<< /Length '+red.length+' >>\nstream\n'+red+'\nendstream');
  if(mixed){
    objects[1]='<< /Type /Pages /Count 3 /Kids [3 0 R 5 0 R 7 0 R] >>';
    objects.push(objects[2].replace('200 200','200 560'));
  }
  const count=objects.length+1;
  let body = '%PDF-1.7\n';
  const offsets = [0];
  objects.forEach((object,i) => {
    offsets.push(body.length);
    body += (i+1) + ' 0 obj\n' + object + '\nendobj\n';
  });
  const start = body.length;
  body += 'xref\n0 '+count+'\n0000000000 65535 f \n' +
    offsets.slice(1).map(offset => String(offset).padStart(10,'0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size '+count+' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n';
  return Buffer.from(body);
}
