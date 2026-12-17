/** @type {import('tailwindcss').Config} */
// Hệ màu theo phong cách Zalo:
//  - sky / indigo = xanh Zalo #0068FF: màu hành động chính (nút, tab đang chọn, liên kết)
//  - rose  = đỏ: số tin chưa đọc, nhắc tên, lỗi
//  - board = thanh điều hướng (xanh đậm ở chế độ sáng, xám đen ở chế độ tối)
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Be Vietnam Pro"', 'ui-sans-serif', 'system-ui', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      colors: {
        sky: {
          50: '#EAF3FF', 100: '#D6E7FF', 200: '#ADCFFF', 300: '#7DB3FF', 400: '#4C94FF',
          500: '#1A76FF', 600: '#0068FF', 700: '#0056D6', 800: '#0047B0', 900: '#003A8C', 950: '#00255C',
        },
        indigo: {
          50: '#EAF3FF', 100: '#D6E7FF', 200: '#ADCFFF', 300: '#7DB3FF', 400: '#4C94FF',
          500: '#1A76FF', 600: '#0068FF', 700: '#0056D6', 800: '#0047B0', 900: '#003A8C', 950: '#00255C',
        },
        rose: {
          50: '#FDF1F0', 100: '#FBE0DD', 200: '#F6C1BB', 300: '#EE968D', 400: '#E5675B',
          500: '#D63A2F', 600: '#BC2E24', 700: '#9C251D', 800: '#7E1F19', 900: '#681C17', 950: '#3A0C09',
        },
        board: {
          DEFAULT: '#005AE0', light: '#1A6EF0', chalk: '#FFFFFF', dim: '#D2E3FF', dark: '#1F2328', 'dark-2': '#2E3238',
        },
        paper: '#EEF0F1',
      },
    },
  },
  plugins: [],
};
