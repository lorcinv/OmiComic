// Expected ascending order, shared by the desktop, archive and Android adapters.
module.exports = {
  reported: ['0_000.jpg', '0_001.jpg', 'a_000.jpg', 'a_001.jpg', 'a_002.jpg', 'a_003.jpg', 'e_001.jpg', 'e_002.jpg'],
  twoPrefixes: ['0_000.jpg', '0_001.jpg', 'a_000.jpg', 'a_001.jpg'],
  overlapping: ['a_000.jpg', 'a_002.jpg', 'a_003.jpg', 'e_001.jpg', 'e_002.jpg'],
  sparse: ['a_000.jpg', 'a_002.jpg', 'a_003.jpg', 'e_001.jpg', 'e_004.jpg'],
  spread: ['001.jpg', '002.jpg', '002_003.jpg', '003.jpg'],
  extras: ['001.jpg', '002.jpg', 'extra_001.jpg', 'extra_002.jpg'],
  cover: ['cover.png', '0_000.jpg', '0_001.jpg', 'a_000.jpg'],
  scans: ['_c.png', '[0.jpg', 'P000A.jpg', 'P000B.jpg', 'P000C.jpg', 'P001.png', 'P002.png', 'P010.png', '书名090.png', '书名100.png'],
  underscores: ['IMG_0001.jpg', '004.jpg', '005_.jpg', '005a__.jpg', '005b.jpg', '006-GIF.gif', 'IMG_0010.jpg', 'IMG_00011.jpg', 'IMG_0011.jpg', 'IMG_0012.jpg'],
};
