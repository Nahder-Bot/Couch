'use strict';

// Shared cross-repo path resolver for Couch's Firebase deploy & Cloud Functions
// mirror (`couch-deploy`, legacy `queuenight`).
//
// Resolution priority:
//   1. Explicit COUCH_DEPLOY_PATH (or legacy QUEUENIGHT_PATH) env var — translates
//      MSYS/Git-Bash `/c/...` paths on Windows and fails loudly if invalid.
//   2. Consolidated sibling repo: ../couch-deploy (under _Side_Projects/Couch/)
//   3. Legacy / alternate paths:  ../queuenight, ~/couch-deploy, ~/queuenight

const fs = require('fs');
const os = require('os');
const path = require('path');

function normalizeEnvPath(rawPath) {
  if (!rawPath) return '';
  let p = String(rawPath).trim();
  if (process.platform === 'win32') {
    const msys = /^\/([a-zA-Z])\/(.*)$/.exec(p);
    if (msys) {
      p = `${msys[1].toUpperCase()}:/${msys[2]}`;
    }
  }
  return path.resolve(p);
}

function resolveCouchDeploy() {
  const explicitRaw = process.env.COUCH_DEPLOY_PATH || process.env.QUEUENIGHT_PATH || '';
  if (explicitRaw) {
    const abs = normalizeEnvPath(explicitRaw);
    const fnDir = path.join(abs, 'functions');
    if (!fs.existsSync(abs) || !fs.existsSync(fnDir)) {
      throw new Error(
        `Explicit COUCH_DEPLOY_PATH/QUEUENIGHT_PATH does not contain functions/: ${abs}`
      );
    }
    return { root: abs, functionsDir: fnDir, tried: [abs] };
  }

  const repoRoot = path.resolve(__dirname, '..');
  const home = os.homedir();
  const candidates = [
    path.resolve(repoRoot, '..', 'couch-deploy'),
    path.resolve(repoRoot, '..', 'queuenight'),
    path.resolve(repoRoot, '..', '..', 'couch-deploy'),
    path.resolve(repoRoot, '..', '..', 'queuenight'),
    path.join(home, 'couch-deploy'),
    path.join(home, 'queuenight'),
  ];

  const seen = new Set();
  const tried = [];
  for (const cand of candidates) {
    const norm = path.normalize(cand);
    const key = process.platform === 'win32' ? norm.toLowerCase() : norm;
    if (seen.has(key)) continue;
    seen.add(key);
    tried.push(norm);
    const fnDir = path.join(norm, 'functions');
    if (fs.existsSync(norm) && fs.existsSync(fnDir)) {
      return { root: norm, functionsDir: fnDir, tried };
    }
  }

  return { root: null, functionsDir: null, tried };
}

module.exports = { resolveCouchDeploy, normalizeEnvPath };
