// Uses the jest and ts-jest the API already installs.
module.exports = {
  testMatch: ["<rootDir>/test/**/*.test.ts?(x)"],
  transform: {
    "\\.tsx?$": ["ts-jest", { tsconfig: { jsx: "react-jsx", module: "commonjs", moduleResolution: "node10", target: "ES2022", esModuleInterop: true, isolatedModules: true }, diagnostics: false }],
  },
};
