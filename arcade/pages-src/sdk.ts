import {BorshInstructionCoder} from "@coral-xyz/anchor";
import iq from "@iqlabs-official/solana-sdk";
import {Buffer} from "buffer";
import type {VersionedTransactionResponse} from "@solana/web3.js";

export {Connection,Keypair,PublicKey,SystemProgram,Transaction} from "@solana/web3.js";
export {ed25519} from "@noble/curves/ed25519.js";
export {iq};

const coder = new BorshInstructionCoder(iq.contract.IQ_IDL);

export function readSignalFilename(transaction: VersionedTransactionResponse): string | undefined {
  const message = transaction.transaction.message;
  const keys = message.getAccountKeys();
  for (const instruction of message.compiledInstructions) {
    if (!keys.get(instruction.programIdIndex)?.equals(iq.contract.PROGRAM_ID)) continue;
    const decoded = coder.decode(Buffer.from(instruction.data));
    if (decoded?.name !== "user_inventory_code_in") continue;
    const metadata = JSON.parse(decoded.data.metadata);
    if (typeof metadata.filename === "string") return metadata.filename;
  }
}
export { GitClient, readOwnerRepos, readLatestCommit, commitTableRef, loadTree, loadBlob, setGatewayUrls } from "@iqlabs-official/git-sdk/browser";
export { batchWallet, sameSignedTransaction } from "../../maker/checks/batch-wallet.mjs";
export { saveKeyMessage, normalizeSignatureBytes, deriveSaveKeypair, estimateSaveCost, topUpBurner, sweepBurner } from "./save-burner.mjs";
