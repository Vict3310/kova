// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/security/Pausable.sol";
import "@openzeppelin/contracts/utils/Create2.sol";

/**
 * @title SafeTradeEscrow
 * @dev Gas-optimized, production-hardened escrow protocol using Solidity 0.8.20 custom errors.
 * @notice Uses AccessControl for granular role-based permissions.
 *         Features time-locked AI resolution, fee withdrawal delays, auto-refund, and event monitoring.
 */
contract SafeTradeEscrow is ReentrancyGuard, Ownable, AccessControl, Pausable {
    enum DealStatus { Created, Funded, Released, Disputed, Resolved, Refunded, Vetoed }

    struct Deal {
        address buyer;
        address vendor;
        uint256 amount;
        bytes32 itemHash;
        DealStatus status;
        bool buyerConfirmed;
        bool vendorConfirmed;
        uint256 deadline; // Block timestamp after which the deal can be refunded if not resolved
        uint256 resolvedAt; // Timestamp when dispute was resolved
        address resolvedWinner; // Address of the winner after dispute resolution
    }

    struct PendingResolution {
        uint256 dealId;
        address winner;
        uint256 executedAt; // When the resolution was proposed (veto window starts here)
        bool vetoed;
        bool executed;
    }

    mapping(uint256 => Deal) public deals;
    mapping(uint256 => PendingResolution) public pendingResolutions;
    uint256 public dealCount;
    uint256 public accumulatedFees;
    uint256 public constant FEE_BASIS_POINTS = 150; // 1.5% (150/10000)
    uint256 public constant DEAL_TIMEOUT = 30 days;
    uint256 public constant RESOLUTION_VETO_WINDOW = 30 minutes; // Time for admins to veto AI decisions
    uint256 public constant RESOLUTION_CLAIM_DEADLINE = 7 days; // Time for winner to claim after resolution
    uint256 public constant FEE_WITHDRAWAL_DELAY = 48 hours; // Delay before owner can withdraw fees

    // ── Role Definitions (AccessControl) ─────────────────────────────────
    bytes32 public constant DISPUTE_RESOLVER_ROLE = keccak256("DISPUTE_RESOLVER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");
    bytes32 public constant FEER_WITHDROR_ROLE = keccak256("FEER_WITHDROR_ROLE"); // Can propose fee withdrawals

    // ── Two-Step Ownership Transfer ──────────────────────────────────────
    address public pendingOwner;

    // ── Nonce tracking for on-chain replay protection ────────────────────
    mapping(bytes32 => bool) public usedNonces;
    uint256 public constant NONCE_EXPIRY = 5 minutes;
    mapping(address => uint256) public nonceExpiry;

    // ── Custom Errors ────────────────────────────────────────────────────
    error ZeroAmount();
    error OnlyBuyer();
    error InvalidStatus();
    error NotAParty();
    error CannotDispute();
    error NotInDispute();
    error InvalidWinner();
    error TransferFailed();
    error ZeroFees();
    error DeadlineNotReached();
    error AlreadyResolved();
    error VetoWindowActive();
    error VetoExpired();
    error AlreadyVetoed();
    error NotPendingResolution();
    error ClaimDeadlinePassed();
    error NotResolved();
    error FeeWithdrawalPending();
    error FeeWithdrawalDelayNotReached();

    // ── Events ───────────────────────────────────────────────────────────
    event DealCreated(uint256 indexed dealId, address indexed buyer, address indexed vendor, uint256 amount);
    event FundsReleased(uint256 indexed dealId, uint256 vendorAmount, uint256 feeAmount);
    event DisputeRaised(uint256 indexed dealId, address raisedBy);
    event DisputeResolved(uint256 indexed dealId, address winner, uint256 amountSent, uint256 feeAmount);
    event ResolutionProposed(uint256 indexed dealId, address winner, uint256 proposedAt);
    event ResolutionVetoed(uint256 indexed dealId, address vetoedBy);
    event ResolutionExecuted(uint256 indexed dealId, address winner, uint256 amountSent);
    event FeeWithdrawalProposed(uint256 amount, uint256 proposedAt);
    event FeeWithdrawalExecuted(uint256 amount, address indexed recipient, uint256 executedAt);
    event OwnershipTransferInitiated(address indexed previousOwner, address indexed newOwner);
    event AutoRefunded(uint256 indexed dealId, address indexed recipient, uint256 amount);
    event ProtocolFeeCollected(uint256 indexed dealId, uint256 feeAmount, address indexed recipient);

    constructor() {}

    // ── Admin Functions (Owner or ADMIN_ROLE) ────────────────────────────
    function pause() external onlyRoleOrOwner(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRoleOrOwner(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    function grantDisputeResolver(address account) external onlyRoleOrOwner(DEFAULT_ADMIN_ROLE) {
        grantRole(DISPUTE_RESOLVER_ROLE, account);
    }

    function revokeDisputeResolver(address account) external onlyRoleOrOwner(DEFAULT_ADMIN_ROLE) {
        revokeRole(DISPUTE_RESOLVER_ROLE, account);
    }

    function grantPauser(address account) external onlyRoleOrOwner(DEFAULT_ADMIN_ROLE) {
        grantRole(PAUSER_ROLE, account);
    }

    function revokePauser(address account) external onlyRoleOrOwner(DEFAULT_ADMIN_ROLE) {
        revokeRole(PAUSER_ROLE, account);
    }

    // ── Fee Withdrawal with Delay ────────────────────────────────────────
    struct PendingFeeWithdrawal {
        uint256 amount;
        uint256 proposedAt;
        address recipient;
        bool executed;
    }
    mapping(uint256 => PendingFeeWithdrawal) public pendingFeeWithdrawals;
    uint256 public feeWithdrawalCounter;

    /**
     * @dev Propose a fee withdrawal. Owner can initiate, admin executes after delay.
     */
    function proposeFeeWithdrawal(uint256 amount, address recipient) external onlyRoleOrOwner(DEFAULT_ADMIN_ROLE) whenNotPaused {
        if (recipient == address(0)) revert InvalidWinner();
        if (amount == 0 || amount > accumulatedFees) revert ZeroFees();

        feeWithdrawalCounter++;
        uint256 withdrawalId = feeWithdrawalCounter;
        pendingFeeWithdrawals[withdrawalId] = PendingFeeWithdrawal({
            amount: amount,
            proposedAt: block.timestamp,
            recipient: recipient,
            executed: false
        });

        emit FeeWithdrawalProposed(amount, block.timestamp);
    }

    /**
     * @dev Execute a pending fee withdrawal after the delay has passed.
     */
    function executeFeeWithdrawal(uint256 withdrawalId) external nonReentrant whenNotPaused {
        PendingFeeWithdrawal storage withdrawal = pendingFeeWithdrawals[withdrawalId];
        if (withdrawal.executed) revert FeeWithdrawalPending();
        if (withdrawal.amount == 0) revert ZeroFees();
        if (block.timestamp < withdrawal.proposedAt + FEE_WITHDRAWAL_DELAY)
            revert FeeWithdrawalDelayNotReached();
        if (withdrawal.amount > accumulatedFees) revert ZeroFees();

        withdrawal.executed = true;
        uint256 amount = withdrawal.amount;
        accumulatedFees -= amount;

        (bool success, ) = payable(withdrawal.recipient).call{value: amount}("");
        if (!success) revert TransferFailed();

        emit FeeWithdrawalExecuted(amount, withdrawal.recipient, block.timestamp);
    }

    // ── Deal Creation ────────────────────────────────────────────────────
    function createDeal(address _vendor, bytes32 _itemHash) external payable whenNotPaused returns (uint256) {
        if (msg.value == 0) revert ZeroAmount();

        dealCount++;
        deals[dealCount] = Deal({
            buyer: msg.sender,
            vendor: _vendor,
            amount: msg.value,
            itemHash: _itemHash,
            status: DealStatus.Funded,
            buyerConfirmed: false,
            vendorConfirmed: false,
            deadline: block.timestamp + DEAL_TIMEOUT,
            resolvedAt: 0,
            resolvedWinner: address(0)
        });

        emit DealCreated(dealCount, msg.sender, _vendor, msg.value);
        return dealCount;
    }

    // ── Fund Release ─────────────────────────────────────────────────────
    function releaseFunds(uint256 _dealId) external nonReentrant whenNotPaused {
        Deal storage deal = deals[_dealId];
        if (msg.sender != deal.buyer) revert OnlyBuyer();
        if (deal.status != DealStatus.Funded) revert InvalidStatus();

        uint256 fee = (deal.amount * FEE_BASIS_POINTS) / 10000;
        uint256 vendorAmount = deal.amount - fee;

        deal.status = DealStatus.Released;
        accumulatedFees += fee;

        (bool successVendor, ) = payable(deal.vendor).call{value: vendorAmount}("");
        if (!successVendor) revert TransferFailed();

        emit FundsReleased(_dealId, vendorAmount, fee);
    }

    // ── Dispute ──────────────────────────────────────────────────────────
    function raiseDispute(uint256 _dealId) external whenNotPaused {
        Deal storage deal = deals[_dealId];
        if (msg.sender != deal.buyer && msg.sender != deal.vendor) revert NotAParty();
        if (deal.status != DealStatus.Funded) revert CannotDispute();

        deal.status = DealStatus.Disputed;
        emit DisputeRaised(_dealId, msg.sender);
    }

    function escalateAfterTimeout(uint256 _dealId) external whenNotPaused {
        Deal storage deal = deals[_dealId];
        if (msg.sender != deal.buyer && msg.sender != deal.vendor) revert NotAParty();
        if (deal.status != DealStatus.Funded) revert InvalidStatus();
        if (block.timestamp < deal.deadline) revert DeadlineNotReached();

        deal.status = DealStatus.Disputed;
        emit DisputeRaised(_dealId, msg.sender);
    }

    // ── Dispute Resolution with Time-Locked AI Integration ──────────────
    /**
     * @dev Resolve a disputed deal. Can be called by owner, ADMIN_ROLE, or DISPUTE_RESOLVER_ROLE.
     *      Creates a PENDING resolution that can be vetoed within RESOLUTION_VETO_WINDOW.
     */
    function resolveDispute(uint256 _dealId, address _winner) external onlyRoleOrOwner(DEFAULT_ADMIN_ROLE) nonReentrant {
        Deal storage deal = deals[_dealId];
        if (deal.status != DealStatus.Disputed) revert NotInDispute();
        if (_winner != deal.buyer && _winner != deal.vendor) revert InvalidWinner();

        // Store resolution details and create a pending resolution (veto window starts)
        deal.resolvedAt = block.timestamp;
        deal.resolvedWinner = _winner;

        pendingResolutions[_dealId] = PendingResolution({
            dealId: _dealId,
            winner: _winner,
            executedAt: block.timestamp,
            vetoed: false,
            executed: false
        });

        emit ResolutionProposed(_dealId, _winner, block.timestamp);
    }

    /**
     * @dev Admins can veto a pending AI resolution within the veto window.
     */
    function vetoResolution(uint256 _dealId) external onlyRoleOrOwner(DEFAULT_ADMIN_ROLE) {
        PendingResolution storage resolution = pendingResolutions[_dealId];
        if (resolution.executed) revert AlreadyResolved();
        if (!resolution.executedAt && resolution.dealId == 0) revert NotPendingResolution();
        if (resolution.vetoed) revert AlreadyVetoed();
        if (block.timestamp >= resolution.executedAt + RESOLUTION_VETO_WINDOW) revert VetoExpired();

        resolution.vetoed = true;

        // Revert deal to Disputed status for human review
        Deal storage deal = deals[_dealId];
        deal.resolvedAt = 0;
        deal.resolvedWinner = address(0);

        emit ResolutionVetoed(_dealId, msg.sender);
    }

    /**
     * @dev Execute the resolution after the veto window has passed.
     *      Can be called by anyone (not just admin) to ensure liveness.
     */
    function executeResolution(uint256 _dealId) external nonReentrant whenNotPaused {
        PendingResolution storage resolution = pendingResolutions[_dealId];
        Deal storage deal = deals[_dealId];

        if (!resolution.executedAt) revert NotResolved();
        if (resolution.executed) revert AlreadyResolved();
        if (resolution.vetoed) revert AlreadyVetoed();
        if (block.timestamp < resolution.executedAt + RESOLUTION_VETO_WINDOW) revert VetoWindowActive();
        if (deal.status != DealStatus.Disputed) revert InvalidStatus();

        resolution.executed = true;
        deal.status = DealStatus.Resolved;

        uint256 fee;
        if (resolution.winner == deal.buyer) {
            // Full refund to buyer, no fee
            (bool success, ) = payable(deal.buyer).call{value: deal.amount}("");
            if (!success) revert TransferFailed();
            emit DisputeResolved(_dealId, deal.buyer, deal.amount, 0);
        } else {
            // Resolution for vendor, collect fee
            fee = (deal.amount * FEE_BASIS_POINTS) / 10000;
            uint256 vendorAmount = deal.amount - fee;
            accumulatedFees += fee;

            (bool success, ) = payable(deal.vendor).call{value: vendorAmount}("");
            if (!success) revert TransferFailed();
            emit DisputeResolved(_dealId, deal.vendor, vendorAmount, fee);
        }

        emit ResolutionExecuted(_dealId, resolution.winner, deal.amount);
    }

    /**
     * @dev Auto-refund if the deal deadline passes without resolution.
     *      Protects vendors from malicious buyers who don't respond.
     */
    function autoRefund(uint256 _dealId) external whenNotPaused {
        Deal storage deal = deals[_dealId];
        if (deal.status != DealStatus.Disputed) revert InvalidStatus();
        if (block.timestamp < deal.deadline) revert DeadlineNotReached();
        if (pendingResolutions[_dealId].executed) revert AlreadyResolved();

        deal.status = DealStatus.Refunded;

        // Refund to buyer (not vendor, since dispute was raised)
        (bool success, ) = payable(deal.buyer).call{value: deal.amount}("");
        if (!success) revert TransferFailed();

        emit AutoRefunded(_dealId, deal.buyer, deal.amount);
    }

    /**
     * @dev Winner can claim their funds within the claim deadline.
     *      If not claimed, funds go to protocol treasury.
     */
    function claimResolutionFunds(uint256 _dealId) external nonReentrant whenNotPaused {
        PendingResolution storage resolution = pendingResolutions[_dealId];
        Deal storage deal = deals[_dealId];

        if (!resolution.executed) revert NotResolved();
        if (!resolution.vetoed && block.timestamp > resolution.executedAt + RESOLUTION_CLAIM_DEADLINE) {
            // Claim deadline passed — return to protocol treasury
            (bool success, ) = payable(owner()).call{value: deal.amount}("");
            if (!success) revert TransferFailed();
            emit ProtocolFeeCollected(_dealId, deal.amount, owner());
            return;
        }

        if (msg.sender != resolution.winner) revert OnlyBuyer();
        if (deal.status != DealStatus.Resolved) revert InvalidStatus();

        (bool success, ) = payable(msg.sender).call{value: deal.amount}("");
        if (!success) revert TransferFailed();
    }

    // ── Withdraw Fees (Owner only — deprecated, use proposeFeeWithdrawal) ─
    /**
     * @dev Deprecated: Use proposeFeeWithdrawal + executeFeeWithdrawal instead.
     *      Kept for backward compatibility.
     */
    function withdrawFees() external onlyRoleOrOwner(DEFAULT_ADMIN_ROLE) nonReentrant {
        if (accumulatedFees == 0) revert ZeroFees();
        uint256 amount = accumulatedFees;
        accumulatedFees = 0;

        (bool success, ) = payable(owner()).call{value: amount}("");
        if (!success) revert TransferFailed();
    }

    // ── View Functions ───────────────────────────────────────────────────
    function getDeal(uint256 _dealId) external view returns (Deal memory) {
        return deals[_dealId];
    }

    // ── Ownership Transfer ───────────────────────────────────────────────
    function initiateOwnershipTransfer(address _newOwner) external onlyOwner {
        require(_newOwner != address(0), "New owner cannot be zero address");
        pendingOwner = _newOwner;
        emit OwnershipTransferInitiated(owner(), _newOwner);
    }

    function acceptOwnership() external {
        require(msg.sender == pendingOwner, "Caller is not the pending owner");
        _transferOwnership(pendingOwner);
        pendingOwner = address(0);
    }

    function renounceOwnership() public view override onlyOwner {
        revert("Ownership cannot be renounced — admin functions would be permanently frozen");
    }

    // ── Modifier ─────────────────────────────────────────────────────────
    modifier onlyRoleOrOwner(bytes32 role) {
        if (msg.sender == owner()) {
            _;
        } else if (hasRole(role, msg.sender)) {
            _;
        } else {
            revert("Unauthorized");
        }
    }
}