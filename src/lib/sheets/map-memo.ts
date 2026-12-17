/**
 * Cache kết quả map dòng Sheet → object domain, gắn với MẢNG DÒNG THÔ trong sheet-cache.
 *
 * Vì sao: sheet-cache giữ dòng thô nhiều giây, nhưng trước đây mỗi request vẫn map lại
 * toàn bộ ~10k+ dòng (CT/GH/DH). Mảng thô còn trong cache thì kết quả map giống hệt nhau →
 * dùng lại. Khi cache hết hạn / bị invalidate (sau mọi lần ghi) mảng thô mới được tạo →
 * WeakMap tự bỏ bản cũ, KHÔNG thể trả dữ liệu cũ hơn sheet-cache.
 *
 * Quy ước: chỉ mapper thuần (không phụ thuộc thời gian/ngữ cảnh). Hàm trả về MẢNG MỚI mỗi lần
 * (caller có thể sort/filter tại chỗ) nhưng các object bên trong được dùng chung → caller
 * KHÔNG được sửa trực tiếp thuộc tính của object (hiện code dùng spread {...d}).
 */
const memo = new WeakMap<object, Map<unknown, unknown[]>>();

export function mapRowsMemo<R extends object, T>(
  rows: R[],
  mapper: (row: R) => T,
  keep?: (item: T) => boolean
): T[] {
  let byMapper = memo.get(rows);
  if (!byMapper) {
    byMapper = new Map();
    memo.set(rows, byMapper);
  }
  const key = keep ? `${mapper.name}|${keep.toString()}` : mapper;
  let mapped = byMapper.get(key) as T[] | undefined;
  if (!mapped) {
    mapped = [];
    for (const r of rows) {
      const it = mapper(r);
      if (!keep || keep(it)) mapped.push(it);
    }
    byMapper.set(key, mapped);
  }
  return mapped.slice();
}
