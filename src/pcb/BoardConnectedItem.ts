/**
 * BoardConnectedItem — TS port of KiCad's BOARD_CONNECTED_ITEM
 * (pcbnew/board_connected_item.h). Anything on a BOARD that carries a net.
 */
import { BoardItem } from './BoardItem';
import { NetInfoItem } from './NetInfo';

export abstract class BoardConnectedItem extends BoardItem {
	protected netInfoRef: NetInfoItem | null = null;
	/** Code requested via setNetCode before/independent of the board's net list. */
	protected pendingNetCode = 0;

	/** Direct net reference (KiCad's GetNet()); null when unconnected. */
	getNet(): NetInfoItem | null {
		return this.netInfoRef;
	}

	/** Set the net by reference (KiCad's SetNet). */
	setNet(net: NetInfoItem | null): void {
		this.netInfoRef = net;
		this.pendingNetCode = net ? net.netCode : 0;
	}

	/** Net code (KiCad's GetNetCode(); 0 when no net). */
	getNetCode(): number {
		return this.netInfoRef ? this.netInfoRef.netCode : this.pendingNetCode;
	}

	/** Set the net by code; the owning Board resolves the NetInfoItem on bind.
	 *  Mirrors KiCad's SetNetCode(int). */
	setNetCode(netCode: number): void {
		this.pendingNetCode = netCode;
		this.netInfoRef = null;
	}

	/** Resolve the pending net code against a board's net list (KiCad binds
	 *  m_netinfo on SetNetCode via the board). Returns the resolved item. */
	resolveNet(binding: { getNetByCode(code: number): NetInfoItem | null }): NetInfoItem | null {
		if (this.pendingNetCode !== 0) {
			this.netInfoRef = binding.getNetByCode(this.pendingNetCode);
		}
		return this.netInfoRef;
	}

	getNetname(): string {
		return this.netInfoRef ? this.netInfoRef.netName : '';
	}

	getNetClassName(): string {
		return this.netInfoRef?.netClass?.name ?? '';
	}
}
