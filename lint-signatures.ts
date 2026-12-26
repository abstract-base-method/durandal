import { relative } from "node:path";
import {
  isArrowFunction,
  isConstructorDeclaration,
  isFunctionExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isSignatureDeclaration,
  isVariableDeclaration,
  type Node,
  type SourceFile,
} from "typescript/ast";
import { API, type Checker, type Signature, SignatureKind } from "typescript/sync";

// A declared function type supplies the whole signature. Context inferred
// from a call such as array.map doesn't count.
function declaredSignatures(node: Node, checker: Checker): readonly Signature[] {
  if (!isArrowFunction(node) && !isFunctionExpression(node)) return [];
  let expression: Node = node;
  while (isParenthesizedExpression(expression.parent)) expression = expression.parent;
  const { parent } = expression;
  if (
    !isVariableDeclaration(parent) &&
    !isPropertyDeclaration(parent) &&
    !isParameterDeclaration(parent)
  ) {
    return [];
  }
  if (parent.initializer !== expression || !parent.type) return [];
  const type = checker.getNonNullableType(checker.getTypeFromTypeNode(parent.type));
  return checker.getSignaturesOfType(type, SignatureKind.Call);
}

function checkFile(file: SourceFile, checker: Checker): void {
  const path = relative(process.cwd(), file.fileName);
  function report(node: Node, message: string): void {
    const { line, character } = file.getLineAndCharacterOfPosition(node.getStart());
    console.error(`${path}:${line + 1}:${character + 1} ${message}`);
    process.exitCode = 1;
  }

  function visit(node: Node): void {
    if (isSignatureDeclaration(node)) {
      const signatures = declaredSignatures(node, checker);
      for (const [index, parameter] of node.parameters.entries()) {
        if (parameter.type) continue;
        const covered = signatures.some(
          (signature: Signature): boolean =>
            signature.hasRestParameter || index < signature.parameters.length,
        );
        if (!covered) report(parameter, "Missing explicit parameter type");
      }
      if (
        !node.type &&
        !signatures.length &&
        !isConstructorDeclaration(node) &&
        !isSetAccessorDeclaration(node)
      ) {
        report(node, "Missing explicit return type");
      }
    }
    node.forEachChild(visit);
  }
  visit(file);
}

const config = "tsconfig.check.json";
using api = new API();
using snapshot = api.createSnapshot({ openProjects: [config] });
const project = snapshot.getConfiguredProject(config);
if (!project || project.parsedCommandLine.errors.length) throw new Error(`Cannot load ${config}`);
for (const path of project.parsedCommandLine.fileNames) {
  const file = project.program.getSourceFile(path);
  if (!file) throw new Error(`Cannot read ${path}`);
  checkFile(file, project.checker);
}
