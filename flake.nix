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
    in
    {
      homeManagerModules.default = import ./home-manager.nix { inherit self; };

      packages = forSystems (
        system:
        let
          durandal = nixpkgs.legacyPackages.${system}.callPackage ./package.nix { };
        in
        {
          inherit durandal;
          default = durandal;
        }
      );

      checks = forSystems (system: {
        inherit (self.packages.${system}) durandal;
      });
    };
}
