import { VISION_DOCUMENT_KINDS } from "@lifequest/vault-core/pure";
import { DoctrineIndex } from "@/components/doctrine/DoctrineIndex";
import { VisionBoardPanel } from "@/components/images/VisionBoardPanel";
import { WingEyebrow } from "@/components/shell/WingEyebrow";

/**
 * Vision, under Define: the doctrine card per domain, and below it the one
 * vision board written in blocks.
 *
 * The board is here rather than on Images because this is the page about the
 * life being reached for; Images is the vault's picture library, and the board's
 * picker reads it from here.
 */
export default function VisionPage() {
  return (
    <div className="doctrine-page studio-sheet">
      <header className="doctrine-page__header studio-sheet__head">
        <div>
          <WingEyebrow page="Vision" />
          <h1 className="studio-sheet__title">Vision</h1>
          <p className="studio-sheet__lead">
            What each area is reaching for, and the board those pictures sit on.
          </p>
        </div>
      </header>
      <DoctrineIndex
        kinds={[...VISION_DOCUMENT_KINDS]}
        basePath="/vision"
        layout="cards"
        studio
      />
      <VisionBoardPanel />
    </div>
  );
}
