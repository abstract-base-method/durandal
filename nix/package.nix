{
  lib,
  stdenv,
  autoPatchelfHook,
  buildNpmPackage,
  gitMinimal,
  nodejs_24,
  makeWrapper,
  ripgrep,
}:
let
  bunArch = if stdenv.hostPlatform.isAarch64 then "aarch64" else "x64";
  # A local callPackage can see ignored workspace build outputs.
  filter =
    path: type:
    let
      name = baseNameOf path;
    in
    if type == "directory" then
      name != "dist" && name != "node_modules"
    else
      lib.hasSuffix ".ts" name || name == "package.json" || name == "tsconfig.json";
  sourceFiles = src: lib.fileset.fromSource (lib.cleanSourceWith { inherit src filter; });
in
buildNpmPackage {
  pname = "durandal";
  version = (lib.importJSON ../package.json).version;
  nodejs = nodejs_24;
  nativeBuildInputs = [ makeWrapper ] ++ lib.optional stdenv.hostPlatform.isLinux autoPatchelfHook;

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../package.json
      ../package-lock.json
      ../tsconfig.json
      ../tsconfig.check.json
      ../lint-signatures.ts
      ../durandal.example.toml
      (sourceFiles ../src)
      (sourceFiles ../test)
      (sourceFiles ../release)
    ];
  };
  npmDepsHash = "sha256-iaYuhjuq4FG7YqyitNtT7fSuwJp8qEAtqTRG8XvDmUw=";
  # Bun's postinstall tries to execute the unpatched Linux binary.
  npmRebuildFlags = lib.optional stdenv.hostPlatform.isLinux "--ignore-scripts";
  preBuild = lib.optionalString stdenv.hostPlatform.isLinux ''
    bunDir=node_modules/@oven/bun-linux-${bunArch}/bin
    autoPatchelf "$bunDir"
    ln -sf "$PWD/$bunDir/bun" node_modules/.bin/bun
  '';

  # The executable carries its JavaScript payload after the runtime.
  dontAutoPatchelf = true;
  dontPatchELF = true;
  dontStrip = true;

  doCheck = true;
  nativeCheckInputs = [ gitMinimal ];

  # The npm tarball test executes its generated CLI in a sandbox without /usr/bin/env.
  preCheck = lib.optionalString stdenv.hostPlatform.isLinux ''
    substituteInPlace release/package-cli.ts \
      --replace-fail '#!/usr/bin/env node' '#!${nodejs_24}/bin/node'
  '';
  checkPhase = ''
    runHook preCheck
    npm test
    runHook postCheck
  '';

  installPhase = ''
    runHook preInstall
    install -Dm755 dist/durandal "$out/bin/durandal"
    wrapProgram "$out/bin/durandal" --prefix PATH : ${lib.makeBinPath [ ripgrep ]}
    runHook postInstall
  '';

  doInstallCheck = true;
  installCheckPhase = ''
    "$out/bin/durandal" --help | grep -F "durandal --list"
  '';

  meta = {
    description = "Full-screen terminal chat with Pi Durable and permission-controlled filesystem tools";
    homepage = "https://github.com/abstract-base-method/durandal";
    mainProgram = "durandal";
  };
}
