export const fullName = { select: { full_name: true } } as const;
export const statusHistory = {
  select: { status: true, created_at: true, users: fullName },
  orderBy: { created_at: 'asc' },
} as const;
export const nameOnly = { select: { name: true } } as const;
export const lotInfo = { select: { lot_number: true, expiry_date: true } } as const;
export const presentationInfo = { select: { name: true, products: { select: { name: true } } } } as const;
