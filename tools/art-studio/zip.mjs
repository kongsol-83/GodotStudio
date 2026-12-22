import zlib from 'node:zlib';

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return { dosDate, dosTime };
}

export function encodeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const { dosDate, dosTime } = dosDateTime();

  for (const item of entries) {
    const nameStr = String(item.name).replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBuf = Buffer.from(nameStr, 'utf8');
    const raw = Buffer.isBuffer(item.data) ? item.data : Buffer.from(item.data);
    const crc = zlib.crc32(raw) >>> 0;
    const deflated = zlib.deflateRawSync(raw, { level: 6 });
    const useDeflate = deflated.length < raw.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : raw;

    const localHead = Buffer.alloc(30);
    localHead.writeUInt32LE(SIG_LOCAL, 0);
    localHead.writeUInt16LE(20, 4); // version needed
    localHead.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHead.writeUInt16LE(method, 8);
    localHead.writeUInt16LE(dosTime, 10);
    localHead.writeUInt16LE(dosDate, 12);
    localHead.writeUInt32LE(crc, 14);
    localHead.writeUInt32LE(payload.length, 18);
    localHead.writeUInt32LE(raw.length, 22);
    localHead.writeUInt16LE(nameBuf.length, 26);
    localHead.writeUInt16LE(0, 28);

    localParts.push(localHead, nameBuf, payload);

    const centralHead = Buffer.alloc(46);
    centralHead.writeUInt32LE(SIG_CENTRAL, 0);
    centralHead.writeUInt16LE(20, 4); // version made by
    centralHead.writeUInt16LE(20, 6); // version needed
    centralHead.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHead.writeUInt16LE(method, 10);
    centralHead.writeUInt16LE(dosTime, 12);
    centralHead.writeUInt16LE(dosDate, 14);
    centralHead.writeUInt32LE(crc, 16);
    centralHead.writeUInt32LE(payload.length, 20);
    centralHead.writeUInt32LE(raw.length, 24);
    centralHead.writeUInt16LE(nameBuf.length, 28);
    centralHead.writeUInt16LE(0, 30);
    centralHead.writeUInt16LE(0, 32);
    centralHead.writeUInt16LE(0, 34);
    centralHead.writeUInt16LE(0, 36);
    centralHead.writeUInt32LE(0, 38);
    centralHead.writeUInt32LE(offset, 42);

    centralParts.push(centralHead, nameBuf);
    offset += localHead.length + nameBuf.length + payload.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(SIG_EOCD, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

export function decodeZip(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  let eocdPos = -1;
  const minPos = Math.max(0, buf.length - 65557);
  for (let p = buf.length - 22; p >= minPos; p--) {
    if (buf.readUInt32LE(p) === SIG_EOCD) {
      eocdPos = p;
      break;
    }
  }
  if (eocdPos < 0) throw new Error('유효한 ZIP 파일이 아닙니다(EOCD 없음)');

  const count = buf.readUInt16LE(eocdPos + 10);
  const cdOffset = buf.readUInt32LE(eocdPos + 16);
  const out = [];
  let pos = cdOffset;

  for (let i = 0; i < count; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== SIG_CENTRAL) {
      throw new Error('ZIP 중앙 디렉터리가 손상되었습니다');
    }
    const method = buf.readUInt16LE(pos + 10);
    const crc = buf.readUInt32LE(pos + 16);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== SIG_LOCAL) {
      throw new Error(`ZIP 항목이 손상되었습니다: ${name}`);
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compBuf = buf.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) {
      data = Buffer.from(compBuf);
    } else if (method === 8) {
      data = zlib.inflateRawSync(compBuf);
    } else {
      throw new Error(`지원하지 않는 ZIP 압축 방식(${method}): ${name}`);
    }
    if (data.length !== uncompSize) {
      throw new Error(`ZIP 압축 해제 크기 불일치: ${name}`);
    }
    const actualCrc = zlib.crc32(data) >>> 0;
    if (actualCrc !== crc) {
      throw new Error(`ZIP CRC 불일치: ${name}`);
    }
    out.push({ name, data });
  }
  return out;
}
