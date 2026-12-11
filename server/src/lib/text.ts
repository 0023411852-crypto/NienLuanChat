/** Bỏ dấu tiếng Việt + chữ thường (dùng chung cho lúc lưu tin và lúc tìm kiếm). */
export function removeAccents(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}
