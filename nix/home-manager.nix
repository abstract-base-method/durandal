{ self }:
{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.programs.durandal;
  inherit (pkgs.stdenv.hostPlatform) system;
  toml = pkgs.formats.toml { };
in
{
  options.programs.durandal = {
    enable = lib.mkEnableOption "Durandal terminal chat";
    package = lib.mkPackageOption self.packages.${system} "durandal" {
      pkgsText = "durandal.packages.${system}";
    };
    settings = lib.mkOption {
      type = toml.type;
      default = { };
      example = lib.literalExpression ''
        {
          theme = "dusk";
          themes.dusk = {
            base = "tokyonight-night";
            cyan = "#89dceb";
          };
          launchLogo = false;
          permissions = "by-tool";
          tools.write_file = "deny";
        }
      '';
      description = "Settings written to $XDG_CONFIG_HOME/durandal/durandal.toml when nonempty.";
    };
  };

  config = lib.mkIf cfg.enable {
    home.packages = [ cfg.package ];
    xdg.configFile."durandal/durandal.toml" = lib.mkIf (cfg.settings != { }) {
      source = toml.generate "durandal.toml" cfg.settings;
    };
  };
}
