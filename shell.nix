{ pkgs ? import <nixpkgs> { } }:

pkgs.mkShell {
  packages = [
    pkgs.git
    pkgs.nodejs_24
    pkgs.prefetch-npm-deps
    pkgs.ripgrep
  ];
}
