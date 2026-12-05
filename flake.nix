{
  description = "Tree-sitter grammar for Ghoti.";

  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs =
    {
      nixpkgs,
      flake-utils,
      ...
    }:
    flake-utils.lib.eachDefaultSystem (
      system:
      let
        pkgs = import nixpkgs { inherit system; };
      in
      with pkgs;
      {
        devShells.default = mkShell {
          buildInputs = [
            tree-sitter
            nodejs
          ];
        };

        packages.default = tree-sitter.buildGrammar {
          language = "ghoti";
          version = "0.4.0";
          src = ./.;
        };
      }
    );
}
