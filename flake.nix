{
  description = "Durandal terminal chat harness";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";

  outputs =
    { self, nixpkgs, ... }:
    let
      systems = [
        "aarch64-darwin"
        "x86_64-darwin"
        "aarch64-linux"
        "x86_64-linux"
      ];
      forSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
      toolchain = pkgs: {
        nodejs = pkgs.nodejs_26;
        inherit (pkgs) ripgrep;
      };
      mkPackage = pkgs: pkgs.callPackage ./nix/package.nix (toolchain pkgs);
    in
    {
      packages = forSystems (
        pkgs:
        let
          durandal = mkPackage pkgs;
        in
        {
          inherit durandal;
          default = durandal;
        }
      );

      devShells = forSystems (pkgs: {
        default = pkgs.mkShell {
          packages = [
            pkgs.git
            pkgs.prefetch-npm-deps
          ]
          ++ builtins.attrValues (toolchain pkgs);
        };
      });

      overlays.default = final: _prev: {
        durandal = mkPackage final;
      };

      homeModules.default = import ./nix/home-manager.nix { inherit self; };
      homeManagerModules = self.homeModules;

      checks = builtins.mapAttrs (_: packages: { inherit (packages) durandal; }) self.packages;
    };
}
