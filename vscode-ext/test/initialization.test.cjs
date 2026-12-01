const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const utils = require('../out/utils');

const nodeModule = require('node:module');

function loadWithVscodeMock(modulePath, mock) {
  const originalLoad = nodeModule._load;
  const sourceDir = path.resolve(__dirname, '../out');
  nodeModule._load = function (request, parent, isMain) {
    if (request === 'vscode') return mock;
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    for (const filename of Object.keys(require.cache)) {
      if (filename.startsWith(sourceDir + path.sep)) delete require.cache[filename];
    }
    return require(modulePath);
  } finally {
    nodeModule._load = originalLoad;
  }
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function createVscodeMock() {
  const commands = new Map();
  const panels = [];

  class MarkdownString {
    constructor() {
      this.value = '';
      this.isTrusted = false;
    }

    appendMarkdown(value) {
      this.value += value;
      return this;
    }
  }

  class Hover {
    constructor(contents) {
      this.contents = contents;
    }
  }

  const mock = {
    Uri: {
      joinPath(base, ...segments) {
        return { toString: () => `${String(base).replace(/\/$/, '')}/${segments.join('/')}` };
      },
    },
    workspace: {
      workspaceFolders: [{ uri: 'file:///workspace' }],
      fs: {
        readFile: async () => {
          throw new Error('Unexpected readFile call');
        },
      },
      getConfiguration: () => ({ get: (_key, fallback) => fallback }),
    },
    commands: {
      registerCommand: (name, callback) => {
        commands.set(name, callback);
        return { dispose: () => undefined };
      },
    },
    languages: { registerHoverProvider: () => ({ dispose: () => undefined }) },
    window: {
      showWarningMessage: async () => undefined,
      showInformationMessage: async () => undefined,
      showErrorMessage: async () => undefined,
      showInputBox: async () => undefined,
      withProgress: async (_options, task) => task(),
      createWebviewPanel: () => {
        const panel = { webview: { html: '' } };
        panels.push(panel);
        return panel;
      },
    },
    ProgressLocation: { Notification: 15 },
    ViewColumn: { One: 1, Beside: 2 },
    MarkdownString,
    Hover,
  };

  return { mock, commands, panels };
}

const hoverLine = 'const answer = 42;';
const targetIndex = utils.djb2Hash(hoverLine) % 64;

function createHexData(targetName = '太极') {
  return {
    hexagrams: Array.from({ length: 64 }, (_, index) => ({
      bin: index.toString(2).padStart(6, '0'),
      name: index === targetIndex ? targetName : `卦${index}`,
      english: `English ${index}`,
      pinyin: `pinyin${index}`,
      tags: ['test'],
      weight: 0.5,
      yao_weights: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
    })),
    tagToOp: {},
  };
}

function encodeJson(value) {
  return new TextEncoder().encode(JSON.stringify(value));
}

function createContext() {
  return {
    extensionUri: 'file:///extension',
    subscriptions: [],
  };
}

function hoverRequest(provider) {
  return provider.provideHover(
    { lineAt: () => ({ text: hoverLine }) },
    { line: 0, character: 0 },
    { isCancellationRequested: false }
  );
}

test('decodeJsonBytes decodes UTF-8 from a Uint8Array view', () => {
  const bytes = encodeJson(createHexData());
  const padded = new Uint8Array(bytes.length + 2);
  padded.set(bytes, 1);

  assert.deepEqual(utils.decodeJsonBytes(padded.subarray(1, -1)), createHexData());
});

test('decodeJsonBytes rejects malformed JSON', () => {
  assert.throws(() => utils.decodeJsonBytes(new TextEncoder().encode('{invalid')), SyntaxError);
});

test('setExtensionContext remains pending until provider data is loaded', async () => {
  const { mock } = createVscodeMock();
  const read = deferred();
  mock.workspace.fs.readFile = () => read.promise;
  const { HexProvider } = loadWithVscodeMock('../out/hexProvider', mock);
  const provider = new HexProvider();

  let completed = false;
  const initialization = Promise.resolve(provider.setExtensionContext(createContext()))
    .then(() => { completed = true; });
  await Promise.resolve();
  const completedBeforeLoad = completed;
  read.resolve(encodeJson(createHexData()));
  await initialization;

  assert.equal(completedBeforeLoad, false);
  assert.equal(provider.getStats().initialized, true);
  assert.equal(provider.getAllHexagrams().length, 64);
});

test('provideHover waits for asynchronous initialization', async () => {
  const { mock } = createVscodeMock();
  const read = deferred();
  mock.workspace.fs.readFile = () => read.promise;
  const { HexHoverProvider } = loadWithVscodeMock('../out/hover', mock);
  const provider = new HexHoverProvider();

  const pending = Symbol('pending');
  let result = pending;
  const hover = Promise.resolve(hoverRequest(provider));
  hover.then((value) => { result = value; });
  await Promise.resolve();
  await Promise.resolve();
  const resultBeforeLoad = result;
  read.resolve(encodeJson(createHexData()));
  const loadedResult = await hover;

  assert.equal(resultBeforeLoad, pending);
  assert.ok(loadedResult);
  assert.match(loadedResult.contents.value, /太极/);
});

test('provideHover decodes UTF-8 JSON bytes instead of comma-separated numbers', async () => {
  const { mock } = createVscodeMock();
  mock.workspace.fs.readFile = async () => encodeJson(createHexData());
  const { HexHoverProvider } = loadWithVscodeMock('../out/hover', mock);

  const result = await hoverRequest(new HexHoverProvider());

  assert.ok(result);
  assert.match(result.contents.value, /\[Hex64\] 太极/);
  assert.match(result.contents.value, /English/);
});

test('hover initialization falls back after malformed JSON', async () => {
  const { mock } = createVscodeMock();
  let reads = 0;
  mock.workspace.fs.readFile = async () => {
    reads += 1;
    return reads === 1
      ? new TextEncoder().encode('{invalid')
      : encodeJson(createHexData());
  };
  const { HexHoverProvider } = loadWithVscodeMock('../out/hover', mock);

  const result = await hoverRequest(new HexHoverProvider());

  assert.equal(reads, 2);
  assert.ok(result);
  assert.match(result.contents.value, /太极/);
});

test('activate reports missing data without exposing commands', async () => {
  const { mock, commands } = createVscodeMock();
  mock.workspace.fs.readFile = async () => { throw new Error('File not found'); };
  const extension = loadWithVscodeMock('../out/extension', mock);

  await assert.rejects(extension.activate(createContext()), /HexLang 数据未加载/);
  assert.equal(commands.size, 0);
});

test('activate waits for provider initialization before exposing commands', async () => {
  const { mock, commands, panels } = createVscodeMock();
  const read = deferred();
  mock.workspace.fs.readFile = () => read.promise;
  const extension = loadWithVscodeMock('../out/extension', mock);

  let completed = false;
  const activation = Promise.resolve(extension.activate(createContext()))
    .then(() => { completed = true; });
  await Promise.resolve();
  const completedBeforeLoad = completed;
  const commandsBeforeLoad = commands.size;
  read.resolve(encodeJson(createHexData()));
  await activation;

  assert.equal(completedBeforeLoad, false);
  assert.equal(commandsBeforeLoad, 0);
  assert.equal(commands.size, 4);
  await commands.get('hexlang.showDashboard')();
  assert.match(panels[0].webview.html, /就绪/);
  assert.match(panels[0].webview.html, /hex64_full\.json/);
});
