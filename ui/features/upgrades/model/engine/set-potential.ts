import { type Cutoff, setBonusNoiseFloorDps } from './cutoff';
import { getItem } from './items';
import { simSlotsForPoolSlot } from './pool';
import type { RankedItem, Ranking, SetContext } from './rank-types';
import { clearsSameGearNoise } from './set-less-copies';
import { bonusKey, brokenSetBonuses, nextImplementedThreshold, type SetThreshold } from './set-value';
import { SIM_ORDER } from './slots';
import type { SpecId } from './types';

type SetContextLike = Partial<
	Pick<
		SetContext,
		'futureBonuses' | 'commitBreaks' | 'singleBreaks' | 'crossesThreshold' | 'setName' | 'piecesWornBefore' | 'usesBonusGear' | 'singleDeltaDps'
	>
>;

type FutureBonus = NonNullable<SetContext['futureBonuses']>[number];

export type SetPotentialTerm =
	| {
			kind: 'bonus';
			setName: string;
			threshold: number;
			worn: number;
			dps: number;
	  }
	| { kind: 'piece'; itemId: number; name: string; dps: number }
	| { kind: 'break'; setName: string; threshold: number; dps: number }
	| {
			kind: 'outcome';
			threshold: number;
			setName: string;
			pieces: Array<{ itemId: number; name: string }>;
			broken: Array<{
				setId: number;
				setName: string;
				threshold: number;
				dps?: number;
			}>;
			bonusGearDps: number;
			isCredited: boolean;
	  };

export function setCreditUnmeasured(ctx: SetContextLike | undefined): boolean {
	const future = ctx?.futureBonuses ?? [];
	if (future.length === 0) return false;
	if (ctx?.usesBonusGear) return future.some(bonusGearUnmeasured);
	return (
		future.some(f => f.dps === undefined || (f.breaks ?? []).some(b => b.dps === undefined) || (f.pieces ?? []).some(p => p.dps === undefined)) ||
		(ctx?.commitBreaks ?? []).some(b => b.dps === undefined)
	);
}

export function bonusGearUnmeasured(
	f: Pick<NonNullable<SetContext['futureBonuses']>[number], 'belowNoise' | 'sameGearDps' | 'bonusGearDps' | 'partnerUnmeasured'>,
): boolean {
	if (f.belowNoise) return false;
	if (f.sameGearDps === undefined) return true;
	return f.bonusGearDps === undefined || f.partnerUnmeasured !== undefined;
}

export function setBonusSubLine(ctx: SetContextLike | undefined, withSetPotential: boolean): 'not_counted' | 'hover_hint' | null {
	if (!ctx) return null;
	const anyDisclosure =
		(ctx.singleBreaks ?? []).length > 0 ||
		ctx.crossesThreshold === true ||
		(ctx.futureBonuses ?? []).length > 0 ||
		(!ctx.usesBonusGear && (ctx.commitBreaks ?? []).length > 0);
	if (!anyDisclosure) return null;
	return withSetPotential && setCreditUnmeasured(ctx) ? 'not_counted' : 'hover_hint';
}

export type SwapBreak = {
	setId: number;
	setName: string;
	threshold: SetThreshold;
	dps?: number;
};

const CLEARED_SLOT_ITEM_ID = 0;

export function ownSwapBreaks(
	row: Pick<RankedItem, 'itemId' | 'slot' | 'slotChoice' | 'removedItems' | 'owned' | 'simmed' | 'setContext'>,
	brokenSetValues: Ranking['brokenSetValues'],
	wornItemIds: readonly number[] | undefined,
	spec: SpecId,
): SwapBreak[] {
	if (row.setContext || row.owned || row.simmed === false || !brokenSetValues || wornItemIds?.length !== SIM_ORDER.length) {
		return [];
	}
	const valueOf = (setId: number, threshold: number) => brokenSetValues.find(v => v.setId === setId && v.threshold === threshold);
	const slotName = row.slotChoice ?? simSlotsForPoolSlot(row.slot, spec, row.itemId)[0];
	if (slotName === undefined) return [];
	const pieces = [
		{ itemId: row.itemId, slotIndex: SIM_ORDER.indexOf(slotName) },
		...(row.removedItems ?? []).map(r => ({
			itemId: CLEARED_SLOT_ITEM_ID,
			slotIndex: SIM_ORDER.indexOf(r.slot),
		})),
	];
	return brokenSetBonuses(
		wornItemIds.map(id => ({ id, gems: [] })),
		pieces,
		getItem(row.itemId)?.setId ?? -1,
		(setId, t) => valueOf(setId, t) !== undefined,
	).map(({ setId, setName, threshold }) => {
		const dps = valueOf(setId, threshold)?.dps;
		return dps === undefined ? { setId, setName, threshold } : { setId, setName, threshold, dps };
	});
}

type CreditBreakdown = {
	credit: number;
	creditedThreshold: number;
	terms: SetPotentialTerm[];
};

function creditBreakdown(ctx: SetContextLike | undefined, cutoff: Cutoff): CreditBreakdown {
	if (ctx?.usesBonusGear) return bonusGearCredit(ctx, cutoff);
	const noiseFloorDps = setBonusNoiseFloorDps(cutoff);
	const future = [...(ctx?.futureBonuses ?? [])].sort((a, b) => a.threshold - b.threshold);
	const floored = (v: number): number => (v > noiseFloorDps ? v : 0);
	const counted = new Set<number>();
	const charged = new Set<string>();
	const terms: SetPotentialTerm[] = [];
	let running = 0;
	let best: Omit<CreditBreakdown, 'terms'> & { keep: number } = {
		credit: 0,
		creditedThreshold: 0,
		keep: 0,
	};
	for (const f of future) {
		const bonus = floored(f.dps!);
		const add = (term: Exclude<SetPotentialTerm, { kind: 'outcome' }>) => {
			terms.push(term);
			running += term.dps;
		};
		if (bonus > 0) {
			add({
				kind: 'bonus',
				setName: ctx?.setName ?? '',
				threshold: f.threshold,
				worn: ctx?.piecesWornBefore ?? 0,
				dps: bonus,
			});
		}
		for (const p of f.pieces ?? []) {
			if (counted.has(p.itemId)) continue;
			counted.add(p.itemId);
			add({ kind: 'piece', itemId: p.itemId, name: p.name, dps: p.dps! });
		}
		for (const brk of f.breaks ?? []) {
			const key = bonusKey(brk);
			if (charged.has(key)) continue;
			charged.add(key);
			if (brk.dps! === 0) continue;
			add({
				kind: 'break',
				setName: brk.setName,
				threshold: brk.threshold,
				dps: -brk.dps!,
			});
		}
		if (bonus > 0 && running > best.credit) {
			best = {
				credit: running,
				creditedThreshold: f.threshold,
				keep: terms.length,
			};
		}
	}
	return {
		credit: best.credit,
		creditedThreshold: best.creditedThreshold,
		terms: terms.slice(0, best.keep),
	};
}

export function canBeCredited(future: Pick<FutureBonus, 'belowNoise' | 'sameGearDps' | 'sameGearSe'>, cutoff: Cutoff): boolean {
	if (future.belowNoise || future.sameGearDps === undefined) return false;
	return clearsSameGearNoise(future.sameGearDps, future.sameGearSe ?? 0, cutoff);
}

function bonusGearCredit(ctx: SetContextLike, cutoff: Cutoff): CreditBreakdown {
	const ownDeltaDps = ctx.singleDeltaDps;
	const eligible = [...(ctx.futureBonuses ?? [])]
		.filter(f => f.bonusGearDps !== undefined && canBeCredited(f, cutoff))
		.sort((a, b) => a.threshold - b.threshold);
	if (ownDeltaDps === undefined || eligible.length === 0) {
		return { credit: 0, creditedThreshold: 0, terms: [] };
	}
	let best = { credit: 0, creditedThreshold: 0 };
	for (const f of eligible) {
		const c = f.bonusGearDps! - ownDeltaDps;
		if (c > best.credit) {
			best = { credit: c, creditedThreshold: f.threshold };
		}
	}
	const terms: SetPotentialTerm[] = eligible.map(f => ({
		kind: 'outcome',
		threshold: f.threshold,
		setName: ctx.setName ?? '',
		pieces: (f.pieces ?? []).map(p => ({ itemId: p.itemId, name: p.name })),
		broken: (f.breaks ?? []).map(b => ({
			setId: b.setId,
			setName: b.setName,
			threshold: b.threshold,
			...(b.dps !== undefined ? { dps: b.dps } : {}),
		})),
		bonusGearDps: f.bonusGearDps!,
		isCredited: f.threshold === best.creditedThreshold,
	}));
	return { ...best, terms };
}

export function crossingLabelCount(
	ctx: Pick<SetContext, 'setId' | 'piecesWornBefore' | 'piecesAfterSwap' | 'crossesThreshold' | 'usesBonusGear'> | undefined,
	usesBonusGear: boolean = ctx?.usesBonusGear === true,
): number | null {
	if (!ctx?.crossesThreshold) return null;
	if (usesBonusGear) return ctx.piecesAfterSwap;
	return nextImplementedThreshold(ctx.setId, ctx.piecesWornBefore) ?? ctx.piecesAfterSwap;
}

export function setPotentialTerms(ctx: SetContextLike | undefined, cutoff: Cutoff): { credit: number; creditedThreshold: number; terms: SetPotentialTerm[] } {
	return creditBreakdown(ctx, cutoff);
}

export type SetPotentialIncrement = {
	kind: 'increment';
	threshold: number;
	setName: string;
	pieces: Array<{ itemId: number; name: string }>;
	broken: Array<{
		setId: number;
		setName: string;
		threshold: number;
		dps?: number;
	}>;
	dps: number;
	isCredited: boolean;
	breaksLineDps?: number;
	piecesLineDps?: number;
};

export function setPotentialIncrements(ctx: SetContextLike | undefined, cutoff: Cutoff): SetPotentialIncrement[] | null {
	if (!ctx?.usesBonusGear || ctx.singleDeltaDps === undefined) return null;
	const outcomes = bonusGearCredit(ctx, cutoff).terms.filter((t): t is Extract<SetPotentialTerm, { kind: 'outcome' }> => t.kind === 'outcome');
	const last = outcomes.findIndex(t => t.isCredited);
	if (last < 0) return null;
	let prevIds = new Set<number>();
	let prevBroken = new Set((ctx.singleBreaks ?? []).map(bonusKey));
	let prevBonusGearDps = ctx.singleDeltaDps;
	const increments: SetPotentialIncrement[] = [];
	for (const term of outcomes.slice(0, last + 1)) {
		const ids = new Set(term.pieces.map(p => p.itemId));
		if ([...prevIds].some(id => !ids.has(id))) return null;
		const broken = term.broken.filter(b => !prevBroken.has(bonusKey(b)));
		const bonus = (ctx.futureBonuses ?? []).find(f => f.threshold === term.threshold);
		const offKeys = new Set((bonus?.bonusOff ?? []).map(bonusKey));
		const offDps = bonus?.bonusOffDps;
		const split = broken.length > 0 && offDps !== undefined && offKeys.size === broken.length && broken.every(b => offKeys.has(bonusKey(b)));
		increments.push({
			kind: 'increment',
			threshold: term.threshold,
			setName: term.setName,
			pieces: term.pieces.filter(p => !prevIds.has(p.itemId)),
			broken,
			dps: term.bonusGearDps - prevBonusGearDps,
			isCredited: term.isCredited,
			...(split
				? {
						breaksLineDps: offDps - prevBonusGearDps,
						piecesLineDps: term.bonusGearDps - offDps,
					}
				: {}),
		});
		prevIds = ids;
		prevBroken = new Set([...prevBroken, ...term.broken.map(bonusKey)]);
		prevBonusGearDps = term.bonusGearDps;
	}
	return increments;
}

export function setPotentialCredit(ctx: SetContextLike | undefined, cutoff: Cutoff): number {
	return creditBreakdown(ctx, cutoff).credit;
}

export function rankableSetPotential(item: Pick<RankedItem, 'setContext'>, cutoff: Cutoff): number {
	if ((item.setContext?.futureBonuses ?? []).length === 0) return 0;
	if (setCreditUnmeasured(item.setContext)) return 0;
	return setPotentialCredit(item.setContext, cutoff);
}
