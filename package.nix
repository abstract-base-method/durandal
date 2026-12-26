{
  lib,
  stdenv,
  autoPatchelfHook,
  buildNpmPackage,
  nodejs_24,
  makeWrapper,
  ripgrep,
}:
buildNpmPackage {
  pname = "durandal";
  version = (lib.importJSON ./package.json).version;
  nodejs = nodejs_24;
  nativeBuildInputs = [ makeWrapper ] ++ lib.optional stdenv.hostPlatform.isLinux autoPatchelfHook;

  src = lib.cleanSourceWith {
    src = ./.;
    filter =
      path: type:
      let
        relative = lib.removePrefix "${toString ./.}/" path;
      in
      if type == "directory" then
        (
          lib.hasPrefix "src/" relative
          && !builtins.elem (baseNameOf path) [
            "dist"
            "node_modules"
          ]
        )
        || builtins.elem relative [
          "src"
          "test"
        ]
      else
        lib.hasSuffix ".ts" relative
        || builtins.elem (baseNameOf path) [
          "durandal.example.toml"
          "package.json"
          "package-lock.json"
          "tsconfig.check.json"
          "tsconfig.json"
        ];
  };
  npmDepsHash = "sha256-cVl5VEXxlysIxooLxbhgxE9qIJTzYVl4kYDrYVqfMZ0=";

  # Bun's postinstall tries to execute the unpatched Linux binary.
  npmRebuildFlags = lib.optional stdenv.hostPlatform.isLinux "--ignore-scripts";
  preBuild = lib.optionalString stdenv.hostPlatform.isLinux ''
    bunDir=node_modules/@oven/bun-linux-${if stdenv.hostPlatform.isAarch64 then "aarch64" else "x64"}/bin
    autoPatchelf "$bunDir"
    ln -sf "$PWD/$bunDir/bun" node_modules/.bin/bun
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
    mainProgram = "durandal";
  };
}
