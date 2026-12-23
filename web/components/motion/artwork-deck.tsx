"use client";

import { useState } from "react";
import { A11y, EffectCards, Keyboard } from "swiper/modules";
import { Swiper, SwiperSlide, type SwiperClass } from "swiper/react";
import "swiper/css";
import "swiper/css/effect-cards";
import { Artwork, Icon } from "@/components/collection-art";

/** A competition's 2 or 3 artworks as a deck to swipe through (Swiper). */
export default function ArtworkDeck({ themes }: { themes: string[] }) {
  const [deck, setDeck] = useState<SwiperClass | null>(null), [at, setAt] = useState(0);
  return (
    <div className="art-deck">
      <Swiper modules={[EffectCards, Keyboard, A11y]} effect="cards" grabCursor keyboard={{ enabled: true, onlyInViewport: true }}
        cardsEffect={{ slideShadows: false, perSlideOffset: 9, perSlideRotate: 3 }} onSwiper={setDeck} onSlideChange={(s) => setAt(s.activeIndex)}>
        {themes.map((theme, i) => <SwiperSlide key={theme} aria-label={`Artwork ${i + 1} of ${themes.length}`}><Artwork theme={theme} priority={i === 0} /></SwiperSlide>)}
      </Swiper>
      <div className="art-deck-bar">
        <button type="button" aria-label="Previous artwork" disabled={at === 0} onClick={() => deck?.slidePrev()}><Icon name="chevronLeft" size={20} /></button>
        <span aria-live="polite">Artwork {at + 1} of {themes.length}</span>
        <button type="button" aria-label="Next artwork" disabled={at === themes.length - 1} onClick={() => deck?.slideNext()}><Icon name="chevronRight" size={20} /></button>
      </div>
    </div>
  );
}
