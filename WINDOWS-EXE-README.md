# NEXORA Windows installer

1. Extract the **entire** ZIP. Do not copy the BAT file on its own.
2. Open the extracted `nexora-feat-dash0-telemetry` folder.
3. Double-click `build.bat` (or `BUILD-WINDOWS.bat`).
4. The script locates the project root, installs dependencies, builds the workspaces, prepares the desktop server, and runs electron-builder.
5. The installer should appear in `nexora-feat-dash0-telemetry\release\`.

If you place the BAT on the Desktop separately, it cannot reliably find the source tree. Keep the full project folder intact. The updated BAT can also detect the project folder when it is in a sibling `nexora-feat-dash0-telemetry` directory.

Requirements: Windows, Node.js 22.15 or newer (npm included), and an internet connection for dependency installation.

Build fix (v4)
--------------
The Next.js configuration now resolves the monorepo tracing root from
process.cwd() instead of __dirname. Next.js transpiles the TypeScript config
to an ES module on Windows, where __dirname is not defined.


Build fix (v5)
--------------
The Next.js production build uses `next build --webpack` rather than
Turbopack. This avoids the missing Windows x64 native Turbopack binding
reported during the Windows build.
