const { expect } = require('chai');

const Plugin = require('../lib/keks_plugin/plugin');
const { makeG7Transmitter, Transmitter } = require('./helpers/g7-transmitter');

async function waitFor(predicate, attempts = 20) {
  for (let i = 0; i < attempts; i += 1) {
    if (predicate()) return;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setImmediate(resolve); });
  }
  throw new Error('timed out waiting for condition');
}

describe('Transmitter lifecycle', () => {
  let fake;

  afterEach(async () => {
    if (fake?.transmitter && !fake.transmitter.shutDown) {
      await fake.transmitter.shutdown();
    }
    fake = null;
    Plugin.instance = null;
  });

  it('auto-starts scanning by default so the one-shot flow still works', async () => {
    fake = makeG7Transmitter();
    await waitFor(() => fake.transmitter.manager.initializeCalls === 1);
    expect(fake.transmitter.autoStart).to.equal(true);
    expect(fake.transmitter.scanning).to.equal(true);
    expect(fake.transmitter.manager.unpairCalls).to.equal(1);
  });

  it('does not scan until start() when autoStart is false', async () => {
    fake = makeG7Transmitter({ options: { autoStart: false } });
    expect(fake.transmitter.manager.initializeCalls).to.equal(0);
    expect(fake.transmitter.scanning).to.equal(false);

    await fake.transmitter.start();

    expect(fake.transmitter.manager.resetCalls).to.equal(1);
    expect(fake.transmitter.manager.initializeCalls).to.equal(1);
    expect(fake.transmitter.scanning).to.equal(true);
  });

  it('listen() starts a scan cycle', async () => {
    fake = makeG7Transmitter({ options: { autoStart: false } });
    await fake.transmitter.listen();
    expect(fake.transmitter.manager.initializeCalls).to.equal(1);
    expect(fake.transmitter.scanning).to.equal(true);
  });

  it('resets per-cycle flags and Bluetooth discovery state on start()', async () => {
    fake = makeG7Transmitter({ options: { autoStart: false } });
    const tx = fake.transmitter;
    tx.backfill = true;
    tx.getVersion = true;
    tx.parser = { stale: true };
    tx.latestReadingSeconds = 1234;

    await tx.start();

    expect(tx.backfill).to.equal(false);
    expect(tx.getVersion).to.equal(false);
    expect(tx.parser).to.equal(null);
    expect(tx.latestReadingSeconds).to.equal(null);
    expect(tx.manager.resetCalls).to.equal(1);
  });

  it('leaves scanning stopped after a cycle until start() is called again', async function cycleEnd() {
    this.timeout(5000);
    fake = makeG7Transmitter({ options: { autoStart: false } });
    const tx = fake.transmitter;
    await tx.start();

    tx.cycleInProgress = true;
    tx.scanning = false;
    await tx.didDisconnect();

    expect(tx.cycleInProgress).to.equal(false);
    expect(tx.scanning).to.equal(false);
    expect(tx.manager.initializeCalls).to.equal(1);

    await tx.start();
    expect(tx.manager.initializeCalls).to.equal(2);
    expect(tx.manager.resetCalls).to.equal(2);
    expect(tx.scanning).to.equal(true);
  });

  it('stop() ends scanning without emitting disconnect', async () => {
    fake = makeG7Transmitter({ options: { autoStart: false } });
    const tx = fake.transmitter;
    let disconnected = false;
    tx.on('disconnect', () => { disconnected = true; });

    await tx.start();
    await tx.stop();

    expect(tx.scanning).to.equal(false);
    expect(tx.manager.stopCalls).to.equal(1);
    expect(disconnected).to.equal(false);
  });

  it('stop() leaves an in-progress read cycle running', async () => {
    fake = makeG7Transmitter({ options: { autoStart: false } });
    const tx = fake.transmitter;
    await tx.start();
    tx.cycleInProgress = true;
    tx.scanning = false;

    await tx.stop();

    expect(tx.cycleInProgress).to.equal(true);
    expect(tx.manager.stopCalls).to.equal(0);
  });

  it('ignores start() while a scan is already running', async () => {
    fake = makeG7Transmitter({ options: { autoStart: false } });
    await fake.transmitter.start();
    await fake.transmitter.start();
    expect(fake.transmitter.manager.initializeCalls).to.equal(1);
  });

  it('reuses the same G7 plugin instance across start() calls', async () => {
    fake = makeG7Transmitter({ options: { autoStart: false } });
    const firstPlugin = fake.transmitter.plugin;
    await fake.transmitter.start();
    await fake.transmitter.stop();
    await fake.transmitter.start();
    expect(fake.transmitter.plugin).to.equal(firstPlugin);
    expect(Plugin.getInstance('1234')).to.equal(firstPlugin);
  });

  it('shutdown() prevents another start()', async () => {
    const transmitter = new Transmitter('1234', undefined, null, null, { autoStart: false });
    fake = { transmitter, restore: () => {} };
    await transmitter.shutdown();
    await transmitter.start();
    expect(transmitter.shutDown).to.equal(true);
    expect(transmitter.manager.shutdownCalls).to.equal(1);
    expect(transmitter.manager.initializeCalls).to.equal(0);
  });
});
