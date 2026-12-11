import { Component, type ReactNode } from 'react';

/** 화면 조각을 받지 못했을 때(망이 끊김, 새 버전 배포) 흰 화면 대신 안내와 다시 불러오기 */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="mx-auto max-w-md px-6 py-16 text-center">
        <p className="text-[20px] font-bold text-ink">화면을 불러오지 못했어요</p>
        <p className="mt-2 text-[15px] leading-[1.7] text-ink-2">인터넷 연결을 확인하고 다시 불러와 주세요. 올린 파일은 이 창에만 있어서 다시 골라야 할 수 있어요.</p>
        <button type="button" onClick={() => window.location.reload()} className="mt-6 h-12 rounded-xl bg-brand-navy px-6 text-[16px] font-bold text-white">
          다시 불러오기
        </button>
      </div>
    );
  }
}
