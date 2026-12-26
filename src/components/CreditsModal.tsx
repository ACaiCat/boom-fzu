import { useEffect, useRef } from 'react';
import { ExternalLink, X } from 'lucide-react';

interface CreditsModalProps {
  open: boolean;
  onClose: () => void;
}

export function CreditsModal({ open, onClose }: CreditsModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (open) el?.showModal();
    return () => el?.close();
  }, [open]);

  return (
    <dialog ref={dialog} aria-label="模型来源与致谢" className="credits"
      onCancel={onClose} onKeyDown={(event) => event.stopPropagation()}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="sketch-box note">
        <header className="flex items-center justify-between mb-4">
          <h2 className="hand-title">模型来源与致谢</h2>
          <button className="sketch-btn" aria-label="关闭" onClick={onClose}>
            <X size={20} strokeWidth={2.2} />
          </button>
        </header>
        <p>本项目仅用于娱乐与 Web 3D 渲染技术演示。旗山校区的建筑、路网和地形由下列开源模型转换而来，经 Draco 压缩。</p>
        <a href="https://github.com/LYFshota/FZU-Campus-3D" target="_blank" rel="noreferrer"
          className="inline-flex items-center gap-2 mt-4 font-bold">
          LYFshota/FZU-Campus-3D <ExternalLink size={16} strokeWidth={2.2} />
        </a>
        <p>福州大学旗山校区 Blender 模型（Qishan-Campus.blend）</p>
        <h3 className="font-bold mt-5 mb-1"><span className="marker">素材与地理数据</span></h3>
        <ul className="list-disc pl-4 pencil">
          <li>植被、材质与天空来自 Poly Haven（CC0）</li>
          <li>路网、水系与建筑轮廓来自 OpenStreetMap contributors（ODbL 1.0）</li>
          <li>街区建筑高度来自 GHS-BUILT-H R2023A（CC BY 4.0）</li>
          <li>地表覆盖来自 ESA WorldCover 2021 v200（CC BY 4.0）</li>
          <li>远山高程来自 Copernicus DEM GLO-30</li>
        </ul>
      </section>
    </dialog>
  );
}
