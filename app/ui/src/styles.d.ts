// A side-effect CSS import carries no types, so main.tsx needs this declaration.
// Vite handles the import at build time; the type system only needs the module
// to exist.
declare module "*.css";

// Vite turns an imported image into its served URL.
declare module "*.png" {
  const url: string;
  export default url;
}

// Vite inlines a file imported with ?raw as its text.
declare module "*.md?raw" {
  const text: string;
  export default text;
}
