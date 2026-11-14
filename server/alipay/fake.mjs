/**
 * fake.mjs — 测试替身，无真实网络请求。
 * 行为可通过构造参数定制，用于覆盖「成功 / active=false / 金额不符 / 网关不可用」等场景。
 */

export function createFakeAlipay({ onPrecreate, onVerify } = {}) {
  let precreateCalls = 0;
  let verifyCalls = 0;
  let seq = 0;

  return {
    get precreateCallCount() { return precreateCalls; },
    get verifyCallCount() { return verifyCalls; },

    async precreate(params) {
      precreateCalls++;
      if (onPrecreate) return onPrecreate(params);
      seq++;
      return { amtPrePayId: `FAKE_PRE_${seq}` };
    },

    async verify(params) {
      verifyCalls++;
      if (onVerify) return onVerify(params);
      throw new Error('createFakeAlipay: onVerify 未提供，测试必须显式指定 verify 返回值');
    },
  };
}
