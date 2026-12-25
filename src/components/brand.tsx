import Link from "next/link";
export const Brand = ({ href = "/" }: { href?: string }) => <Link href={href} className="brand">
  <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#ad380d" /><path d="M16 6 8 9v6.500c0 5.500 3.500 8.700 8 10.500 4.500-1.800 8-5 8-10.500V9z" fill="#fff" /><path d="m12 15.700 3 3 5.300-5.600" fill="none" stroke="#ad380d" strokeWidth="2.400" strokeLinecap="round" strokeLinejoin="round" /></svg>RotaGuard</Link>;
