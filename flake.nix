{
  description = "Durandal terminal chat harness";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";

  outputs =
    { self, nixpkgs, ... }:
    let
      forSystems = nixpkgs.lib.genAttrs [
        "aarch64-darwin"
        "x86_64-darwin"
        "aarch64-linux"
        "x86_64-linux"
      ];
      mkPackage = pkgs: pkgs.callPackage ./nix/package.nix { };
    in
    {
      packages = forSystems (
        system:
        let
          durandal = mkPackage nixpkgs.legacyPackages.${system};
        in
        {
          inherit durandal;
          default = durandal;
        }
      );

      overlays.default = final: _prev: {
        durandal = mkPackage final;
      };

      homeModules.default = import ./nix/home-manager.nix { inherit self; };
      homeManagerModules = self.homeModules;

      checks = forSystems (system: {
        inherit (self.packages.${system}) durandal;
      });
    };
}
