import { ChoiceItem } from '@/lib/api';

type BattleCardLayout = 'battleTop' | 'battleBottom';

export type CardContentProps = {
  choice: ChoiceItem;
  details: string[];
  highlight?: boolean;
};

export type BattleCardProps = {
  choice: ChoiceItem;
  details: string[];
  layout: BattleCardLayout;
};
