import { DREAM_DOCUMENT_KINDS } from "@lifequest/vault-core/pure";
import { DoctrineIndex } from "@/components/doctrine/DoctrineIndex";
import { WingEyebrow } from "@/components/shell/WingEyebrow";

export default function DreamPage() {
  return (
    <div className="doctrine-page studio-sheet">
      <header className="doctrine-page__header studio-sheet__head">
        <div>
          <WingEyebrow page="Dream" />
          <h1 className="studio-sheet__title">Dream</h1>
          <p className="studio-sheet__lead">
            Beliefs, principles, purpose, and strategy for each area.
          </p>
        </div>
      </header>
      <DoctrineIndex
        kinds={[...DREAM_DOCUMENT_KINDS]}
        basePath="/dream"
        layout="cards"
        studio
      />
    </div>
  );
}
