// The 17 question codes of CapSolver ReCaptchaV2Classification, read from
// https://docs.capsolver.com/en/guide/recognition/ReCaptchaClassification/ on 2026-12-14,
// with the English words of a grid prompt (captcha puzzle mode spec 2.5, Q2: English only).

const LABELS: readonly { code: string; words: readonly string[] }[] = [
  { code: "/m/0pg52", words: ["taxi", "taxis"] },
  { code: "/m/01bjv", words: ["bus", "buses"] },
  { code: "/m/02yvhj", words: ["school bus", "school buses"] },
  { code: "/m/04_sv", words: ["motorcycle", "motorcycles"] },
  { code: "/m/013xlm", words: ["tractor", "tractors"] },
  { code: "/m/01jk_4", words: ["chimney", "chimneys"] },
  { code: "/m/014xcs", words: ["crosswalk", "crosswalks"] },
  { code: "/m/015qff", words: ["traffic light", "traffic lights"] },
  { code: "/m/0199g", words: ["bicycle", "bicycles"] },
  { code: "/m/015qbp", words: ["parking meter", "parking meters"] },
  { code: "/m/0k4j", words: ["car", "cars"] },
  { code: "/m/015kr", words: ["bridge", "bridges"] },
  { code: "/m/019jd", words: ["boat", "boats"] },
  { code: "/m/0cdl1", words: ["palm tree", "palm trees"] },
  { code: "/m/09d_r", words: ["mountains or hills", "mountain", "mountains", "hill", "hills"] },
  { code: "/m/01pns0", words: ["fire hydrant", "fire hydrants"] },
  { code: "/m/01lynh", words: ["stair", "stairs"] },
];

// Longest phrase first, so "school bus" wins over "bus".
const PHRASES = LABELS.flatMap(({ code, words }) => words.map((word) => ({ code, pattern: new RegExp(`\\b${word}\\b`) })))
  .sort((a, b) => b.pattern.source.length - a.pattern.source.length);

/** The question code of an English grid prompt, or undefined when no table phrase matches. */
export function capsolverQuestion(prompt: string): string | undefined {
  const text = prompt.toLowerCase().replace(/\s+/g, " ");
  return PHRASES.find(({ pattern }) => pattern.test(text))?.code;
}
