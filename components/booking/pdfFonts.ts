import path from "node:path";
import { Font } from "@react-pdf/renderer";

/** Reads Arabic and Latin. The standard PDF fonts have no Arabic letters. */
export const ARABIC_PDF_FONT = "ContractArabic";

Font.register({
  family: ARABIC_PDF_FONT,
  fonts: [
    { src: path.join(process.cwd(), "public/fonts/Tajawal-Regular.ttf"), fontWeight: 400 },
    { src: path.join(process.cwd(), "public/fonts/Tajawal-Bold.ttf"), fontWeight: 700 },
  ],
});
