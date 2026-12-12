import { useEffect, useRef, useState } from 'react';
import { PATCH_NOTES } from '../data/patchNotes.js';
import { dismissPatchNotes } from '../settings.js';
import { TransitionVeil, useSceneTransition } from './SceneTransition.jsx';

export default function PatchNotesDialog({ version, onClose }) {
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const [dismissError, setDismissError] = useState(false);
  const transition = useSceneTransition();
  const requestClose = () => transition(() => dialog.current?.close());

  function dismissAndClose() {
    if (dismissPatchNotes(version)) requestClose();
    else setDismissError(true);
  }

  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal();
    closeButton.current.focus({ preventScroll: true });
  }, []);

  return (
    <dialog ref={dialog} className="game-dialog patch-notes-dialog" aria-labelledby="patch-notes-title"
      onClose={onClose}
      onCancel={(event) => { event.preventDefault(); requestClose(); }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right ||
          event.clientY < bounds.top || event.clientY > bounds.bottom) requestClose();
      }}>
      <header className="game-header">
        <div>
          <h2 id="patch-notes-title">패치노트</h2>
          <p className="patch-notes-current">현재 게임 버전 v{version}</p>
        </div>
        <button ref={closeButton} type="button" className="settings-close" aria-label="패치노트 닫기"
          data-initial-focus onClick={requestClose}>×</button>
      </header>
      <section className="game-body patch-notes-body" aria-label="버전별 변경 사항" tabIndex={0}>
        {PATCH_NOTES.map((release) => (
          <article className="patch-release" key={release.version}>
            <header className="patch-release-meta">
              <span>v{release.version}</span>
              <time dateTime={release.releasedOn}>{release.releasedOn}</time>
            </header>
            <h3>{release.title}</h3>
            <ul>
              {release.changes.map((change) => <li key={change}>{change}</li>)}
            </ul>
          </article>
        ))}
      </section>
      <footer className="patch-notes-footer">
        <button type="button" className="game-secondary" onClick={dismissAndClose}>다음 버전까지 숨기기</button>
        {dismissError && <p role="alert">이 브라우저에 선택을 저장할 수 없습니다.</p>}
      </footer>
      <TransitionVeil />
    </dialog>
  );
}
