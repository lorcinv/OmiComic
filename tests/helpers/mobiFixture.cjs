/** Original, tiny MOBI fixtures. No copyrighted books or external executables. */
function mobiFixture(pages,images=[],options={}){
  const text=Buffer.from('<html><head><title>Omi fixture</title></head><body>'+pages.join('<mbp:pagebreak/>')+'</body></html>');
  const texts=[];for(let n=0;n<text.length;n+=4096)texts.push(text.subarray(n,n+4096));
  const tags=options.exthTags??[],titleOffset=260+tags.length*12;
  const first=Buffer.alloc(titleOffset+20);first.writeUInt16BE(options.compression??1,0);first.writeUInt32BE(text.length,4);first.writeUInt16BE(texts.length,8);first.writeUInt16BE(4096,10);first.writeUInt16BE(options.encryption??0,12);
  first.write('MOBI',16);first.writeUInt32BE(232,20);first.writeUInt32BE(2,24);first.writeUInt32BE(65001,28);first.writeUInt32BE(1234,32);first.writeUInt32BE(6,36);first.writeUInt32BE(titleOffset,84);first.writeUInt32BE(11,88);first.writeUInt32BE(texts.length+1,108);first.writeUInt32BE(0x40,128);first.writeUInt32BE(0xffffffff,244);writeExth(first,248,tags);first.write('Omi fixture',titleOffset);
  return palmBook([first,...texts,...images]);
}

function writeExth(header, offset, tags) {
  header.write('EXTH', offset);
  header.writeUInt32BE(12 + tags.length * 12, offset + 4);
  header.writeUInt32BE(tags.length, offset + 8);
  for (const [type, value] of tags) {
    offset += 12;
    header.writeUInt32BE(type, offset);
    header.writeUInt32BE(12, offset + 4);
    header.writeUInt32BE(value, offset + 8);
  }
}

function palmBook(records) {
  const header=Buffer.alloc(78+records.length*8+2);header.write('Omi fixture');header.write('BOOKMOBI',60);header.writeUInt16BE(records.length,76);
  let offset=header.length;for(let n=0;n<records.length;n++){header.writeUInt32BE(offset,78+n*8);header.writeUInt32BE(n+1,82+n*8);offset+=records[n].length;}
  return Buffer.concat([header,...records]);
}

function variableLength(value) {
  const bytes = [128 | (value & 127)];
  while ((value >>= 7) > 0) bytes.unshift(value & 127);
  return bytes;
}

function kf8SkeletonIndex(chapters) {
  const tagx = Buffer.alloc(24);
  tagx.write('TAGX');
  tagx.writeUInt32BE(tagx.length, 4);
  tagx.writeUInt32BE(1, 8);
  tagx.set([1, 1, 1, 0, 6, 2, 2, 0, 0, 0, 0, 1], 12);
  const index = Buffer.alloc(192);
  index.write('INDX');
  index.writeUInt32BE(index.length, 4);
  index.writeUInt32BE(192, 20);
  index.writeUInt32BE(chapters.length ? 1 : 0, 24);
  index.writeUInt32BE(65001, 28);
  if (!chapters.length) return [Buffer.concat([index, tagx])];

  let textOffset = 0;
  const entries = chapters.map((chapter, number) => {
    const name = Buffer.from(String(number));
    const entry = Buffer.from([name.length, ...name, 3, 128, ...variableLength(textOffset), ...variableLength(chapter.length)]);
    textOffset += chapter.length;
    return entry;
  });
  const data = Buffer.alloc(192);
  data.write('INDX');
  data.writeUInt32BE(data.length, 4);
  data.writeUInt32BE(data.length + entries.reduce((sum, entry) => sum + entry.length, 0), 20);
  data.writeUInt32BE(entries.length, 24);
  const idxt = Buffer.alloc(4 + entries.length * 2);
  idxt.write('IDXT');
  let offset = data.length;
  entries.forEach((entry, number) => {
    idxt.writeUInt16BE(offset, 4 + number * 2);
    offset += entry.length;
  });
  return [Buffer.concat([index, tagx]), Buffer.concat([data, ...entries, idxt])];
}

/** Small, original KF8 with a stored OPF spine and one optional SVG flow. */
function kf8Fixture(pages, order, images, svgFlow, exthTags = []) {
  const chapters = pages.map(body => Buffer.from('<html><head></head><body>' + body + '</body></html>'));
  const main = Buffer.concat(chapters);
  const text = svgFlow ? Buffer.concat([main, Buffer.from(svgFlow)]) : main;
  const header = Buffer.alloc(292 + exthTags.length * 12);
  header.writeUInt16BE(1, 0);
  header.writeUInt32BE(text.length, 4);
  header.writeUInt16BE(1, 8);
  header.writeUInt16BE(4096, 10);
  header.write('MOBI', 16);
  header.writeUInt32BE(264, 20);
  header.writeUInt32BE(2, 24);
  header.writeUInt32BE(65001, 28);
  header.writeUInt32BE(1234, 32);
  header.writeUInt32BE(8, 36);
  header.writeUInt32BE(6, 108);
  header.writeUInt32BE(0x40, 128);
  header.writeUInt32BE(2, 192);
  header.writeUInt32BE(svgFlow ? 2 : 1, 196);
  header.writeUInt32BE(0xffffffff, 244);
  header.writeUInt32BE(3, 248);
  header.writeUInt32BE(4, 252);
  header.writeUInt32BE(0xffffffff, 260);
  writeExth(header, 280, exthTags);
  const fdst = Buffer.alloc(svgFlow ? 28 : 20);
  fdst.write('FDST');
  fdst.writeUInt32BE(12, 4);
  fdst.writeUInt32BE(svgFlow ? 2 : 1, 8);
  fdst.writeUInt32BE(main.length, 16);
  if (svgFlow) {
    fdst.writeUInt32BE(main.length, 20);
    fdst.writeUInt32BE(text.length, 24);
  }
  const spine = '<package><spine>' + order.map(id => '<itemref idref="page' + id + '" skelid="' + id + '"/>').join('') + '</spine></package>';
  const rescHeader = Buffer.alloc(16);
  rescHeader.write('RESC');
  const resc = Buffer.concat([rescHeader, Buffer.from('size=' + spine.length.toString(32).toUpperCase() + '&version=1&' + spine)]);
  return palmBook([header, text, fdst, ...kf8SkeletonIndex([]), ...kf8SkeletonIndex(chapters), ...images, resc]);
}

function azw3Fixtures(cover) {
  const invalid = Buffer.from('Invalid cover');
  const pages = ['<p>KF8 first chapter</p>', '<p>KF8 second chapter</p>'];
  const standalone = kf8Fixture(pages, [0, 1], [invalid, cover], undefined, [[201, 0], [202, 1]]);
  const legacy = mobiFixture(['<p>Legacy chapter</p>'], [invalid], {exthTags: [[121, 4], [201, 0]]});
  const secondary = kf8Fixture(pages, [0, 1], [cover], undefined, [[201, 0]]);
  const records = book => {
    const count = book.readUInt16BE(76);
    return Array.from({length: count}, (_, index) => {
      const start = book.readUInt32BE(78 + index * 8);
      return book.subarray(start, index + 1 < count ? book.readUInt32BE(86 + index * 8) : book.length);
    });
  };
  return {standalone, hybrid: palmBook([...records(legacy), Buffer.from('BOUNDARY'), ...records(secondary)])};
}

module.exports={mobiFixture,kf8Fixture,azw3Fixtures};
