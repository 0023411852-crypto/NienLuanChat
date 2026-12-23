export function uniqueMembers(text: string) {
  const seen = new Set<string>();
  return text.split(/[\s,;]+/).filter(value => {
    const key = value.includes('@') ? value.toLowerCase() : value;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function readMemberFile(text: string) {
  const rows = text.split(/\r\n?|\n/).filter(line => line.trim()).map(line =>
    line.split(/[,;\t](?=(?:[^"]*"[^"]*")*[^"]*$)/).map(cell => cell.trim().replace(/^"|"$/g, '').trim())
  );
  const header = (rows[0] ?? []).map(cell => cell.toLowerCase().replace(/[\s_-]/g, ''));
  const email = header.indexOf('email');
  const code = header.findIndex(key => ['mssv', 'studentcode', 'mãsinhviên'].includes(key));
  const hasHeader = email >= 0 || code >= 0;
  const entries = rows.slice(hasHeader ? 1 : 0).map((row, index) => {
    const value = hasHeader ? row[code] || row[email] : row[0];
    if (!value || !/^(?:[^\s@,;"]+@[^\s@,;"]+|[a-zA-Z0-9_-]+)$/.test(value)) {
      throw new Error(`Kiểm tra email hoặc MSSV ở dòng dữ liệu ${index + 1}.`);
    }
    return value;
  });
  if (!entries.length) throw new Error('Tệp chưa có danh sách thành viên.');
  return entries;
}
