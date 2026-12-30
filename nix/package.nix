{
  lib,
  stdenv,
  autoPatchelfHook,
  buildNpmPackage,
  nodejs,
  makeWrapper,
  ripgrep,
}:
let
  bunArch = if stdenv.hostPlatform.isAarch64 then "aarch64" else "x64";
  bunDir = "node_modules/@oven/bun-${stdenv.hostPlatform.node.platform}-${bunArch}/bin";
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
  inherit nodejs;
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
  npmDepsHash = "sha256-M4qLUAkhcMpItDpa5+c1aumyM8wZieU5SXnvyOD1qo8=";
  # Use the locked platform binary without Bun's postinstall download fallback.
  npmRebuildFlags = [ "--ignore-scripts" ];
  preBuild = ''
    if [ ! -x "${bunDir}/bun" ]; then
      echo "Missing executable at ${bunDir}/bun" >&2
      exit 1
    fi
    ${lib.optionalString stdenv.hostPlatform.isLinux ''autoPatchelf "${bunDir}"''}
    ln -sf "$PWD/${bunDir}/bun" node_modules/.bin/bun
  '';

  # The executable carries its JavaScript payload after the runtime.
  dontAutoPatchelf = true;
  dontPatchELF = true;
  dontStrip = true;

  doCheck = true;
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
