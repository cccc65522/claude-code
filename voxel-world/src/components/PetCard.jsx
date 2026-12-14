import { useEffect, useRef, useState } from 'react';
import { MAX_NAME, SCARF_COLORS, sanitizePetName } from '../game/pets.js';
import { SPECIES, animalName } from '../game/animals.js';

// 宠物卡片：改名字、围巾颜色，让它跟着你还是在原地等着。Enter（或点“好了”）保存，Esc 不改。
// 打字时不截字（用输入法拼音时会被截坏），保存时才只留前 6 个字
export default function PetCard({ pet, fresh, onSave, onClose, isTouch }) {
  const [name, setName] = useState(pet.pet.name);
  const [stay, setStay] = useState(pet.pet.stay);
  const [color, setColor] = useState(pet.pet.color);
  const input = useRef(null);
  useEffect(() => {
    const el = input.current;
    if (!el || isTouch) return; // 手机上不自动弹键盘
    el.focus();
    el.select();
  }, [isTouch]);
  const save = () => onSave({ name: sanitizePetName(name, pet.pet.name), stay, color });
  const length = Array.from(name.trim()).length;
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel bag pet-card" role="dialog" aria-label="宠物">
        <div className="bag-head">
          <h2>{fresh ? '新伙伴' : pet.pet.name}</h2>
          <button type="button" className="close" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <p className="bag-note">
          {fresh
            ? `${animalName(pet)}吃了你喂的东西，把你当成妈妈了，以后会一直跟着你。给它起个名字吧。`
            : `你的${SPECIES[pet.species].name}${pet.baby ? '（还小，过一会儿长大）' : ''}。`}
        </p>
        <label className="pet-field">
          <span className="pet-label">名字</span>
          <input
            ref={input}
            className="pet-name"
            value={name}
            aria-label="宠物的名字"
            onChange={(e) => setName(e.target.value.replace(/[\r\n]/g, ''))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                save();
              }
            }}
          />
          <span className={'pet-count' + (length > MAX_NAME ? ' over' : '')}>
            {length}/{MAX_NAME}
          </span>
        </label>
        <div className="pet-field">
          <span className="pet-label">围巾</span>
          <div className="swatches" role="radiogroup" aria-label="围巾颜色">
            {SCARF_COLORS.map((c, i) => (
              <button
                key={c.name}
                type="button"
                role="radio"
                aria-checked={i === color}
                aria-label={`${c.name}色`}
                title={`${c.name}色`}
                className={'swatch' + (i === color ? ' current' : '')}
                style={{ background: c.color }}
                onClick={() => setColor(i)}
              />
            ))}
          </div>
        </div>
        <div className="pet-field">
          <span className="pet-label">平时</span>
          <div className="pet-modes" role="radiogroup" aria-label="跟着还是等着">
            <button type="button" role="radio" aria-checked={!stay} className={!stay ? 'current' : ''} onClick={() => setStay(false)}>
              跟着我
            </button>
            <button type="button" role="radio" aria-checked={stay} className={stay ? 'current' : ''} onClick={() => setStay(true)}>
              在这儿等着
            </button>
          </div>
        </div>
        <div className="sign-actions">
          <button type="button" onClick={onClose}>不改了</button>
          <button type="button" className="primary" onClick={save}>好了</button>
        </div>
        <p className="bag-foot">
          {isTouch ? '点“好了”保存' : 'Enter 保存，Esc 不改'}。名字最多 {MAX_NAME} 个字。跟丢了它会自己跑回你身边；等着的会一直坐在原地，地图上能找到它。
        </p>
      </div>
    </div>
  );
}
