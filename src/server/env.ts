/** APP_URL wins. Without it, Vercel's own address is used: the live domain in production, this deployment's address in a preview. */
export const appUrl = () => {
  const vercel = process.env.VERCEL_ENV === "production" ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL;
  return (process.env.APP_URL || (vercel ? `https://${vercel}` : "http://localhost:3000")).replace(/\/$/, "");
};
