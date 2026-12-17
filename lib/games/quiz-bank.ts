// quiz-bank.ts — ngân hàng câu hỏi trắc nghiệm cho "Quiz tri thức".
//
// Seed trên session → cả 2 máy pick cùng bộ câu (pickQuiz) — không cần
// truyền câu hỏi qua moves. Thêm câu hỏi = append vào QUIZ_BANK (KHÔNG
// reorder/sửa index cũ — seed selection phụ thuộc vị trí mảng).

import { mulberry32, shuffled } from "./seed";

export interface QuizQ {
  /** chủ đề hiển thị chip */
  cat: "Khoa học" | "Địa lý" | "Lịch sử" | "Toán" | "Tiếng Anh" | "Đời sống";
  q: string;
  /** 4 đáp án */
  c: [string, string, string, string];
  /** index đáp án đúng */
  a: number;
}

export const QUIZ_BANK: readonly QuizQ[] = [
  // ── Khoa học ──
  { cat: "Khoa học", q: "Hành tinh nào gần Mặt Trời nhất?", c: ["Sao Thuỷ", "Sao Kim", "Trái Đất", "Sao Hoả"], a: 0 },
  { cat: "Khoa học", q: "Nước sôi ở bao nhiêu độ C?", c: ["90°C", "95°C", "100°C", "110°C"], a: 2 },
  { cat: "Khoa học", q: "Con vật nào lớn nhất trên Trái Đất?", c: ["Voi châu Phi", "Cá voi xanh", "Cá mập trắng", "Hươu cao cổ"], a: 1 },
  { cat: "Khoa học", q: "Cơ thể người có bao nhiêu chiếc răng sữa?", c: ["16", "20", "24", "28"], a: 1 },
  { cat: "Khoa học", q: "Khí nào cây xanh hấp thụ để quang hợp?", c: ["Oxy", "Nitơ", "CO₂", "Hydro"], a: 2 },
  { cat: "Khoa học", q: "Loài chim nào KHÔNG biết bay?", c: ["Chim cánh cụt", "Chim sẻ", "Chim bồ câu", "Chim én"], a: 0 },
  { cat: "Khoa học", q: "Mặt Trời là gì?", c: ["Hành tinh", "Ngôi sao", "Sao chổi", "Vệ tinh"], a: 1 },
  { cat: "Khoa học", q: "Cơ quan nào bơm máu đi khắp cơ thể?", c: ["Phổi", "Gan", "Tim", "Thận"], a: 2 },
  { cat: "Khoa học", q: "Ánh sáng đi nhanh hay âm thanh đi nhanh?", c: ["Âm thanh", "Ánh sáng", "Bằng nhau", "Tuỳ thời tiết"], a: 1 },
  { cat: "Khoa học", q: "Ong mật làm mật từ gì?", c: ["Nhựa cây", "Mật hoa", "Nước mưa", "Phấn hoa"], a: 1 },
  { cat: "Khoa học", q: "Kim tự tháp ở Ai Cập được xây bằng gì?", c: ["Gỗ", "Đá", "Gạch nung", "Bê tông"], a: 1 },
  { cat: "Khoa học", q: "Bộ phận nào của cây hút nước từ đất?", c: ["Lá", "Thân", "Rễ", "Hoa"], a: 2 },
  // ── Địa lý ──
  { cat: "Địa lý", q: "Thủ đô của Việt Nam là gì?", c: ["Huế", "Đà Nẵng", "Hà Nội", "TP.HCM"], a: 2 },
  { cat: "Địa lý", q: "Sông nào dài nhất Việt Nam?", c: ["Sông Hồng", "Sông Mekong", "Sông Đồng Nai", "Sông Hương"], a: 1 },
  { cat: "Địa lý", q: "Châu lục nào lớn nhất?", c: ["Châu Phi", "Châu Mỹ", "Châu Á", "Châu Âu"], a: 2 },
  { cat: "Địa lý", q: "Đỉnh núi cao nhất Việt Nam?", c: ["Bạch Mã", "Fansipan", "Bà Nà", "Lang Biang"], a: 1 },
  { cat: "Địa lý", q: "Vịnh Hạ Long thuộc tỉnh nào?", c: ["Quảng Ninh", "Hải Phòng", "Thanh Hoá", "Ninh Bình"], a: 0 },
  { cat: "Địa lý", q: "Tháp Eiffel nằm ở nước nào?", c: ["Anh", "Ý", "Pháp", "Đức"], a: 2 },
  { cat: "Địa lý", q: "Đại dương lớn nhất thế giới?", c: ["Đại Tây Dương", "Ấn Độ Dương", "Thái Bình Dương", "Bắc Băng Dương"], a: 2 },
  { cat: "Địa lý", q: "Sa mạc lớn nhất thế giới?", c: ["Gobi", "Sahara", "Kalahari", "Atacama"], a: 1 },
  { cat: "Địa lý", q: "Việt Nam có bao nhiêu tỉnh thành?", c: ["58", "61", "63", "65"], a: 2 },
  { cat: "Địa lý", q: "Quốc gia nào có hình chữ S trên bản đồ?", c: ["Thái Lan", "Lào", "Việt Nam", "Campuchia"], a: 2 },
  { cat: "Địa lý", q: "Hồ nước ngọt lớn nhất Việt Nam?", c: ["Hồ Tây", "Hồ Ba Bể", "Hồ Lắk", "Hồ Xuân Hương"], a: 1 },
  { cat: "Địa lý", q: "Cố đô Huế nằm bên dòng sông nào?", c: ["Sông Hương", "Sông Hàn", "Sông Lam", "Sông Cửu Long"], a: 0 },
  // ── Lịch sử ──
  { cat: "Lịch sử", q: "Hai Bà Trưng khởi nghĩa chống quân nào?", c: ["Nam Hán", "Hán", "Tống", "Minh"], a: 1 },
  { cat: "Lịch sử", q: "Anh hùng dân tộc đánh tan quân Nam Hán trên sông Bạch Đằng?", c: ["Lý Thường Kiệt", "Trần Hưng Đạo", "Ngô Quyền", "Quang Trung"], a: 2 },
  { cat: "Lịch sử", q: "Chiến thắng Điện Biên Phủ năm nào?", c: ["1945", "1954", "1968", "1975"], a: 1 },
  { cat: "Lịch sử", q: "Bác Hồ đọc Tuyên ngôn Độc lập ở đâu?", c: ["Huế", "Nghệ An", "Hà Nội", "TP.HCM"], a: 2 },
  { cat: "Lịch sử", q: "Trần Hưng Đạo nổi tiếng với chiến thắng chống quân nào?", c: ["Nguyên-Mông", "Minh", "Thanh", "Tống"], a: 0 },
  { cat: "Lịch sử", q: "Câu 'Thân em như tấm lụa đào' là của ai?", c: ["Hồ Xuân Hương", "Bà Huyện Thanh Quan", "Đoàn Thị Điểm", "Hồ Thị Kỷ"], a: 0 },
  { cat: "Lịch sử", q: "Vua nào dời đô về Thăng Long (Hà Nội)?", c: ["Lý Công Uẩn", "Lê Lợi", "Ngô Quyền", "Gia Long"], a: 0 },
  { cat: "Lịch sử", q: "Trận Bạch Đằng năm 938 dùng mưu kế gì?", c: ["Cắm cọc ngầm", "Đốt thuyền", "Vây hãm", "Phá đê"], a: 0 },
  // ── Toán tư duy ──
  { cat: "Toán", q: "Số nguyên tố nhỏ nhất là?", c: ["0", "1", "2", "3"], a: 2 },
  { cat: "Toán", q: "12 × 12 = ?", c: ["124", "134", "144", "154"], a: 2 },
  { cat: "Toán", q: "1 giờ 30 phút = bao nhiêu phút?", c: ["80", "90", "100", "130"], a: 1 },
  { cat: "Toán", q: "Hình có 4 cạnh bằng nhau và 4 góc vuông là hình gì?", c: ["Hình chữ nhật", "Hình vuông", "Hình thoi", "Hình thang"], a: 1 },
  { cat: "Toán", q: "Tổng 3 góc trong tam giác bằng?", c: ["90°", "120°", "180°", "360°"], a: 2 },
  { cat: "Toán", q: "100 - 47 = ?", c: ["53", "57", "63", "67"], a: 0 },
  { cat: "Toán", q: "Chu vi hình vuông cạnh 5cm là?", c: ["10cm", "15cm", "20cm", "25cm"], a: 2 },
  { cat: "Toán", q: "Số nào chia hết cho cả 2, 3 và 5?", c: ["25", "30", "42", "55"], a: 1 },
  // ── Tiếng Anh ──
  { cat: "Tiếng Anh", q: "'Dog' nghĩa là gì?", c: ["Con mèo", "Con chó", "Con chim", "Con cá"], a: 1 },
  { cat: "Tiếng Anh", q: "Màu 'red' là màu gì?", c: ["Xanh", "Vàng", "Đỏ", "Tím"], a: 2 },
  { cat: "Tiếng Anh", q: "'Thank you' nghĩa là?", c: ["Xin lỗi", "Cảm ơn", "Chào bạn", "Tạm biệt"], a: 1 },
  { cat: "Tiếng Anh", q: "Con gì kêu 'meo meo'?", c: ["Dog", "Cat", "Bird", "Duck"], a: 1 },
  { cat: "Tiếng Anh", q: "'Apple' là loại gì?", c: ["Rau", "Thịt", "Trái cây", "Đồ uống"], a: 2 },
  { cat: "Tiếng Anh", q: "'Monday' là ngày nào?", c: ["Thứ hai", "Thứ ba", "Chủ nhật", "Thứ bảy"], a: 0 },
  { cat: "Tiếng Anh", q: "Quốc kỳ nước Mỹ có bao nhiêu ngôi sao?", c: ["48", "50", "51", "52"], a: 1 },
  // ── Đời sống ──
  { cat: "Đời sống", q: "Quốc hoa của Việt Nam?", c: ["Hoa đào", "Hoa mai", "Hoa sen", "Hoa hồng"], a: 2 },
  { cat: "Đời sống", q: "Món ăn nổi tiếng của Việt Nam là?", c: ["Sushi", "Phở", "Pizza", "Kimchi"], a: 1 },
  { cat: "Đời sống", q: "Trung thu trẻ em hay rước gì?", c: ["Đèn lồng", "Pháo hoa", "Diều", "Đèn trời"], a: 0 },
  { cat: "Đời sống", q: "1 ngày có bao nhiêu giờ?", c: ["12", "20", "24", "30"], a: 2 },
  { cat: "Đời sống", q: "Rồng trong truyện Việt Nam thường tượng trưng cho?", c: ["Sức mạnh xấu", "Vua và sự linh thiêng", "Mưa gió", "Bóng tối"], a: 1 },
  { cat: "Đời sống", q: "Khi ngủ trưa nên làm gì trước?", c: ["Ăn thật no", "Đánh răng", "Chạy nhảy", "Xem TV"], a: 1 },
  { cat: "Đời sống", q: "Tết Nguyên Đán còn gọi là?", c: ["Tết Trung thu", "Tết Âm lịch", "Tết Dương lịch", "Tết Đoan ngọ"], a: 1 },
] as const;

/** Số câu mỗi trận quiz. */
export const QUIZ_COUNT = 8;

/** Chọn `count` câu deterministic theo seed — cả 2 máy cùng bộ. */
export function pickQuiz(seed: number, count = QUIZ_COUNT): QuizQ[] {
  const rnd = mulberry32(seed ^ 0x5eed);
  return shuffled(QUIZ_BANK, rnd).slice(0, count);
}
