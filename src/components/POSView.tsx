import React, {
  Profiler,
  memo,
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
} from 'react';
import {
  X,
  Trash2,
  CreditCard,
  Banknote,
  RotateCcw,
  Undo,
  Lock,
  Unlock,
  Eye,
  ChefHat,
  CheckCircle,
  Beef,
  Clock,
  Pencil,
  User,
  Home,
  Truck,
  DollarSign,
  Smartphone,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragEndEvent,
  DragStartEvent,
  DragOverlay,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  rectSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Product,
  db,
  AppSettings,
  Sale,
  SaleItem,
  Combo,
  KdsMode,
  KDSOrder,
  KDSOrderItem,
  resolveKdsMode,
  patchAppSettings,
} from '../lib/indexeddb';
import { useProducts } from '../hooks/useProducts';
import {
  applySaleEdit,
  checkoutSale,
  KDS_POST_WITHOUT_ID_MESSAGE,
  markSaleDeliveredByNumber,
  markSaleKdsSync,
  persistedKdsOrderId,
  readPersistedSaleForKds,
  saleBlocksRepeatKdsPost,
  settleUnpaidSale,
  toCheckoutItems,
  updateSaleMeta,
  usableKdsOrderId,
} from '../lib/saleCheckout';
import { putKdsOrderEdit } from '../lib/kdsEditSync';
import { assertImportUnlocked } from '../lib/importLock';
import { planSaleEdit } from '../lib/saleEditMatch';
import {
  availableRecipeStock,
  cartCanFulfill,
  countFulfillableCopies,
  snapshotFromCatalog,
  type StockLine,
} from '../lib/saleStock';
import {
  applyGroupedIngredientToggle,
  kdsComboInstances,
} from '../lib/kdsIngredientEdit';
import { setPosBusyState } from '../lib/posBusy';
import { useCashDrawer } from '../hooks/useCashDrawer';
import { findOptimalChange } from '../lib/cashChange';
import {
  cartSubtotalMinor,
  cartTotalPesos,
} from '../lib/cartTotal';
import { amountToMinor, minorToPesosNumber } from '../lib/money';
import { useMateriaPrima } from '../hooks/useMateriaPrima';
import { useCombo, ComboSelection } from '../hooks/useCombo';
import { useTheme } from '../contexts/ThemeContext';
import { formatPrice, formatNumber } from '../lib/utils';
import {
  kdsReconnectDelayMs,
  notifyLocalKdsChange,
  subscribeLocalKdsChange,
} from '../lib/kdsLocalNotice';
import {
  capitalizeCustomerName,
  formatScheduledTimeInput,
  isValidScheduledTime,
} from '../lib/posOrderFields';
import {
  calculatedFixedComboPriceIsSellable,
  defaultComboSelectionsFromSlots,
  pricePartsFromComboSelections,
  resolveComboUnitPrice,
  variableIngredientExtra,
} from '../lib/pricing';
import { cashDuePesos } from '../lib/money';
import { editSaleTotal } from '../lib/editSaleTotal';
import { ViewLoader } from './LoadingScreen';
import { PosCustomerNameField } from './pos/PosCustomerNameField';
import {
  SSB_MEASURE,
  countCardCommit,
  countPosCommit,
} from '../lib/measureCommits';
import {
  CATALOG_STAMP_KEY,
  readCatalogEpoch,
  readCatalogStamp,
} from '../lib/catalogEpoch';

interface VariableIngredientSelection {
  materia_prima_id: string;
  name: string;
  quantity: number;
  unit_price: number;
}

interface CartItem extends Product {
  quantity: number;
  cartItemId: string; // unique per cart entry (allows same product with different mods)
  removedIngredients: string[]; // materia prima names removed
  variableIngredients?: VariableIngredientSelection[]; // variable quantity ingredients
  // Combo-specific fields
  isCombo?: boolean;
  comboId?: string;
  comboName?: string;
  comboSelections?: ComboSelection[];
}

// KDSOrder and KDSOrderItem are now imported from indexeddb.ts

interface IngredientInfo {
  id: string;
  name: string;
  removed: boolean;
  // Variable quantity fields
  is_variable?: boolean;
  min_quantity?: number;
  max_quantity?: number;
  default_quantity?: number;
  price_per_unit?: number;
  selected_quantity?: number;
}

const BILLS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];

const POINTER_SENSOR_OPTIONS = {
  activationConstraint: { distance: 8 },
};
const TOUCH_SENSOR_OPTIONS = {
  activationConstraint: { delay: 150, tolerance: 5 },
};
const KEYBOARD_SENSOR_OPTIONS = {
  coordinateGetter: sortableKeyboardCoordinates,
};

interface SortableProductItemProps {
  product: Product;
  isLocked: boolean;
  onAddToCart: (product: Product) => void;
  onLongPress: (product: Product) => void;
  stockCount: number;
  displayPrice: number;
  hasRemovableIngredients: boolean;
  isOutOfStock: boolean;
}

const SortableProductItem = memo(function SortableProductItem({
  product,
  isLocked,
  onAddToCart,
  onLongPress,
  stockCount,
  displayPrice,
  hasRemovableIngredients,
  isOutOfStock,
}: SortableProductItemProps) {
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isLongPress = useRef(false);
  const pointerStart = useRef<{ x: number; y: number } | null>(null);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: product.id,
    disabled: isLocked,
    data: { type: 'product' },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    touchAction: isLocked ? 'pan-y' : 'none',
  };

  const handlePointerDown = (event: React.PointerEvent) => {
    isLongPress.current = false;
    pointerStart.current = { x: event.clientX, y: event.clientY };
    longPressTimer.current = setTimeout(() => {
      isLongPress.current = true;
      onLongPress(product);
    }, 500);
  };

  const handlePointerUp = () => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
    if (!isLongPress.current) {
      onAddToCart(product);
    }
    isLongPress.current = false;
  };

  const handlePointerLeave = () => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  const handlePointerCancel = () => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
    isLongPress.current = false;
  };

  React.useEffect(() => {
    return () => {
      if (longPressTimer.current) {
        clearTimeout(longPressTimer.current);
        longPressTimer.current = null;
      }
    };
  }, []);

  const card = (
    <div
      ref={setNodeRef}
      style={style}
      className='relative h-full'
      data-ssb-card={product.id}
      {...(isLocked ? {} : { ...attributes, ...listeners })}
    >
      <button
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={
          isLocked && !isOutOfStock ? handlePointerDown : undefined
        }
        onPointerUp={isLocked && !isOutOfStock ? handlePointerUp : undefined}
        onPointerLeave={
          isLocked && !isOutOfStock ? handlePointerLeave : undefined
        }
        onPointerCancel={
          isLocked && !isOutOfStock ? handlePointerCancel : undefined
        }
        onPointerMove={
          isLocked && !isOutOfStock
            ? (event) => {
                const start = pointerStart.current;
                if (!start) return;
                if (
                  Math.abs(event.clientX - start.x) > 8 ||
                  Math.abs(event.clientY - start.y) > 8
                ) {
                  handlePointerCancel();
                }
              }
            : undefined
        }
        onClick={
          isLocked && !isOutOfStock
            ? undefined
            : !isOutOfStock
            ? () => onAddToCart(product)
            : undefined
        }
        disabled={isOutOfStock}
        className={`w-full h-full p-6 rounded-lg shadow-md transition-all duration-200 relative flex flex-col justify-between ${
          isOutOfStock
            ? 'opacity-50 cursor-not-allowed'
            : isLocked
            ? 'hover:shadow-xl select-none'
            : 'cursor-move'
        }`}
        style={{
          backgroundColor: 'var(--color-primary)',
          color: 'var(--color-on-primary)',
          contentVisibility: 'auto',
          containIntrinsicSize: '160px',
        }}
      >
        {isOutOfStock && (
          <div
            className='absolute top-2 left-2 px-2 py-0.5 rounded text-xs font-bold'
            style={{
              backgroundColor: 'rgba(0,0,0,0.5)',
              color: 'white',
            }}
          >
            SIN STOCK
          </div>
        )}
        {hasRemovableIngredients && !isOutOfStock && (
          <div
            className='absolute top-2 right-2 p-1 rounded-md opacity-80'
            style={{ backgroundColor: 'var(--color-on-primary)' }}
            title='Mantené presionado para personalizar'
          >
            <Beef size={14} style={{ color: 'var(--color-primary)' }} />
          </div>
        )}
        <div>
          <div className='text-lg font-bold mb-2'>{product.name}</div>
        </div>
        <div>
          <div className='text-2xl font-bold mb-1'>
            {formatPrice(displayPrice)}
          </div>
          <div className='text-sm opacity-90'>
            Stock: {formatNumber(stockCount)}
          </div>
        </div>
      </button>
    </div>
  );
  if (!SSB_MEASURE) return card;
  return (
    <Profiler id={`card-${product.id}`} onRender={countCardCommit}>
      {card}
    </Profiler>
  );
});

interface SortableComboItemProps {
  combo: Combo;
  isLocked: boolean;
  onOpenComboModal: (combo: Combo) => void;
  isOutOfStock: boolean;
  stockCount: number;
  displayPrice: number;
}

const SortableComboItem = memo(function SortableComboItem({
  combo,
  isLocked,
  onOpenComboModal,
  isOutOfStock,
  stockCount,
  displayPrice,
}: SortableComboItemProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: `combo-${combo.id}`,
    disabled: isLocked,
    data: { type: 'combo' },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    touchAction: isLocked ? 'pan-y' : 'none',
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className='relative h-full'
      {...(isLocked ? {} : { ...attributes, ...listeners })}
    >
      <button
        onClick={
          isLocked && !isOutOfStock ? () => onOpenComboModal(combo) : undefined
        }
        disabled={isOutOfStock}
        className={`w-full h-full p-6 rounded-lg shadow-md transition-all duration-200 text-left relative flex flex-col justify-between ${
          isOutOfStock
            ? 'opacity-50 cursor-not-allowed'
            : isLocked
            ? 'hover:shadow-xl select-none'
            : 'cursor-move'
        }`}
        style={{
          backgroundColor: 'var(--color-accent)',
          color: 'var(--color-on-accent)',
          contentVisibility: 'auto',
          containIntrinsicSize: '160px',
        }}
      >
        {isOutOfStock && (
          <div
            className='absolute top-2 left-2 px-2 py-0.5 rounded text-xs font-bold z-10'
            style={{
              backgroundColor: 'rgba(0,0,0,0.5)',
              color: 'white',
            }}
          >
            SIN STOCK
          </div>
        )}
        <div>
          <div className='text-lg font-bold mb-2'>{combo.name.replace('Combo', '')}</div>
        </div>
        <div>
          <div className='text-2xl font-bold mb-1'>
            {formatPrice(displayPrice)}
          </div>
          <div className='flex items-center gap-2'>
          <div className='text-sm opacity-90'>
            {combo.slots.length} producto
            {combo.slots.length !== 1 ? 's' : ''}
          </div>
          <div className='text-sm opacity-90'>|</div>
          <div className='text-sm opacity-90'>
            Stock: {stockCount}
          </div>
          </div>
        </div>
        <div
          className='absolute top-2 right-2 px-2 py-0.5 rounded text-xs font-semibold'
          style={{
            backgroundColor: 'rgba(255,255,255,0.2)',
          }}
        >
          COMBO
        </div>
      </button>
    </div>
  );
});

interface SortableCategoryProps {
  category: string;
  isLocked: boolean;
  children: React.ReactNode;
}

const SortableCategory = memo(function SortableCategory({
  category,
  isLocked,
  children,
}: SortableCategoryProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: `category-${category}`,
    disabled: isLocked,
    data: { type: 'category' },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div ref={setNodeRef} style={style} className='mb-8'>
      <h2
        {...(isLocked ? {} : { ...attributes, ...listeners })}
        className={`text-xl font-semibold capitalize mb-4 ${
          isLocked ? '' : 'cursor-move hover:opacity-80 transition-opacity'
        }`}
        style={{
          color: 'var(--color-text)',
          touchAction: isLocked ? 'pan-y' : 'none',
        }}
      >
        {category}
      </h2>
      {children}
    </div>
  );
});

const getBurgerType = (productName: string): 'simple' | 'double' | 'triple' => {
  const lower = productName.toLowerCase();
  if (lower.includes('triple')) return 'triple';
  if (lower.includes('simple')) return 'simple';
  return 'double';
};

const PosCatalogGrid = memo(function PosCatalogGrid({
  categories,
  selectedCategory,
  selectedBurgerType,
  sortedCombos,
  productsById,
  productsByCategory,
  isLayoutLocked,
  showPayment,
  onAddToCart,
  onOpenComboModal,
  getProductStock,
  getDisplayPrice,
  productsWithRemovableIngredients,
  productStocksReady,
  comboStockStatus,
  comboStockCounts,
  comboDisplayPrices,
}: {
  categories: string[];
  selectedCategory: string | null;
  selectedBurgerType: 'simple' | 'double' | 'triple' | null;
  sortedCombos: Combo[];
  productsById: Map<string, Product>;
  productsByCategory: Map<string, Product[]>;
  isLayoutLocked: boolean;
  showPayment: boolean;
  onAddToCart: (product: Product) => void;
  onOpenComboModal: (combo: Combo) => void;
  getProductStock: (product: Product) => number;
  getDisplayPrice: (product: Product) => number;
  productsWithRemovableIngredients: Set<string>;
  productStocksReady: boolean;
  comboStockStatus: Record<string, boolean>;
  comboStockCounts: Record<string, number>;
  comboDisplayPrices: Record<string, number>;
}) {
  const comboMatchesBurgerType = (
    combo: Combo,
    burgerType: 'simple' | 'double' | 'triple'
  ): boolean => {
    for (const slot of combo.slots) {
      for (const productId of slot.product_ids) {
        const product = productsById.get(productId);
        if (product && product.category === 'hamburguesas') {
          if (getBurgerType(product.name) === burgerType) {
            return true;
          }
        }
      }
    }
    return false;
  };

  return (
    <div className='p-6 pt-0'>
      <SortableContext
        items={categories.map((cat) => `category-${cat}`)}
        disabled={isLayoutLocked}
      >
        {categories
          .filter(
            (cat) => selectedCategory === null || cat === selectedCategory
          )
          .map((category) => {
            if (category === 'combos') {
              let filteredCombos = sortedCombos;
              if (selectedBurgerType !== null) {
                filteredCombos = sortedCombos.filter((combo) =>
                  comboMatchesBurgerType(combo, selectedBurgerType)
                );
              }
              const comboIds = filteredCombos.map((c) => `combo-${c.id}`);
              return (
                <SortableCategory
                  key='combos'
                  category='combos'
                  isLocked={isLayoutLocked}
                >
                  <SortableContext
                    items={comboIds}
                    strategy={rectSortingStrategy}
                    disabled={isLayoutLocked}
                  >
                    <div
                      className={`grid gap-4 ${
                        showPayment
                          ? 'grid-cols-1 sm:grid-cols-2'
                          : 'grid-cols-2 md:grid-cols-3 lg:grid-cols-3'
                      }`}
                    >
                      {filteredCombos.map((combo) => (
                        <SortableComboItem
                          key={combo.id}
                          combo={combo}
                          isLocked={isLayoutLocked}
                          onOpenComboModal={onOpenComboModal}
                          isOutOfStock={comboStockStatus[combo.id] === false}
                          stockCount={comboStockCounts[combo.id] || 0}
                          displayPrice={
                            comboDisplayPrices[combo.id] ??
                            combo.fixed_price ??
                            0
                          }
                        />
                      ))}
                    </div>
                  </SortableContext>
                </SortableCategory>
              );
            }

            const categoryProducts = (
              productsByCategory.get(category) || []
            ).filter((p) => {
              if (
                category === 'hamburguesas' &&
                selectedBurgerType !== null
              ) {
                if (getBurgerType(p.name) !== selectedBurgerType) return false;
              }
              return true;
            });
            const categoryProductIds = categoryProducts.map((p) => p.id);

            return (
              <SortableCategory
                key={category}
                category={category}
                isLocked={isLayoutLocked}
              >
                <SortableContext
                  items={categoryProductIds}
                  strategy={rectSortingStrategy}
                  disabled={isLayoutLocked}
                >
                  <div
                    className={`grid gap-4 ${
                      showPayment
                        ? 'grid-cols-1 sm:grid-cols-2'
                        : 'grid-cols-2 md:grid-cols-3 lg:grid-cols-3'
                    }`}
                  >
                    {categoryProducts.map((product) => (
                      <SortableProductItem
                        key={product.id}
                        product={product}
                        isLocked={isLayoutLocked}
                        onAddToCart={onAddToCart}
                        onLongPress={onAddToCart}
                        stockCount={getProductStock(product)}
                        displayPrice={getDisplayPrice(product)}
                        hasRemovableIngredients={productsWithRemovableIngredients.has(
                          product.id
                        )}
                        isOutOfStock={
                          (product.uses_materia_prima && !productStocksReady) ||
                          getProductStock(product) <= 0
                        }
                      />
                    ))}
                  </div>
                </SortableContext>
              </SortableCategory>
            );
          })}
      </SortableContext>
    </div>
  );
});

const PosCatalogDnd = memo(function PosCatalogDnd({
  sensors,
  onDragStart,
  onDragEnd,
  activeProduct,
  activeCombo,
  activeCategory,
  getProductStock,
  getDisplayPrice,
  comboDisplayPrices,
  ...gridProps
}: {
  sensors: React.ComponentProps<typeof DndContext>['sensors'];
  onDragStart: (event: DragStartEvent) => void;
  onDragEnd: (event: DragEndEvent) => void;
  activeProduct: Product | null;
  activeCombo: Combo | null;
  activeCategory: string | null;
  getProductStock: (product: Product) => number;
  getDisplayPrice: (product: Product) => number;
  comboDisplayPrices: Record<string, number>;
} & React.ComponentProps<typeof PosCatalogGrid>) {
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
    >
      <PosCatalogGrid
        {...gridProps}
        getProductStock={getProductStock}
        getDisplayPrice={getDisplayPrice}
        comboDisplayPrices={comboDisplayPrices}
      />
      <DragOverlay>
        {activeProduct ? (
          <div className='opacity-80 rotate-3 scale-105 shadow-2xl'>
            <button
              className='w-full p-6 rounded-lg'
              style={{
                backgroundColor: 'var(--color-primary)',
                color: 'var(--color-on-primary)',
              }}
            >
              <div className='text-lg font-bold mb-2'>{activeProduct.name}</div>
              <div className='text-2xl font-bold mb-1'>
                {formatPrice(getDisplayPrice(activeProduct))}
              </div>
              <div className='text-sm opacity-90'>
                Stock: {formatNumber(getProductStock(activeProduct))}
              </div>
            </button>
          </div>
        ) : activeCombo ? (
          <div className='opacity-80 rotate-3 scale-105 shadow-2xl'>
            <button
              className='w-full p-6 rounded-lg'
              style={{
                backgroundColor: 'var(--color-accent)',
                color: 'var(--color-on-accent)',
              }}
            >
              <div className='text-lg font-bold mb-2'>{activeCombo.name}</div>
              <div className='text-2xl font-bold mb-1'>
                {formatPrice(
                  comboDisplayPrices[activeCombo.id] ??
                    activeCombo.fixed_price ??
                    0
                )}
              </div>
              <div className='text-sm opacity-90'>COMBO</div>
            </button>
          </div>
        ) : activeCategory ? (
          <div
            className='opacity-80 scale-105 shadow-2xl backdrop-blur-sm rounded-lg px-4 py-2'
            style={{ backgroundColor: 'var(--color-background-secondary)' }}
          >
            <h2
              className='text-xl font-semibold capitalize'
              style={{ color: 'var(--color-text)' }}
            >
              {activeCategory}
            </h2>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
});

export function POSView({ visible = true }: { visible?: boolean }) {
  const {
    products,
    loading,
    refresh: refreshProducts,
    applyLocalDeductions: applyLocalProductDeductions,
  } = useProducts();
  const {
    bills: cashBills,
    refresh: refreshCashDrawer,
  } = useCashDrawer();
  const {
    refresh: refreshMateriaPrima,
    applyLocalDeductions: applyLocalMateriaDeductions,
    refreshCache: refreshMateriaPrimaCache,
    getProductMateriaPrimaCached,
    materiaPrima,
    productMPCache,
  } = useMateriaPrima();
  const {
    combos,
    updateCombosOrder,
    refresh: refreshCombos,
  } = useCombo();
  const { syncThemeToKDS } = useTheme();

  const [cart, setCart] = useState<CartItem[]>([]);
  const cartRef = useRef<CartItem[]>([]);
  cartRef.current = cart;
  const [showPayment, setShowPayment] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<
    'cash' | 'online' | 'card' | 'on_delivery' | 'unpaid'
  >('cash');
  const [cashReceived, setCashReceived] = useState(0);
  const [processing, setProcessing] = useState(false);
  const checkoutBusyRef = useRef(false);
  const [billHistory, setBillHistory] = useState<number[]>([]);
  const [productStocks, setProductStocks] = useState<Record<string, number>>(
    {}
  );
  const [productStocksReady, setProductStocksReady] = useState(false);
  const checkoutAttemptRef = useRef<string | null>(null);
  const kdsRetryRef = useRef<null | (() => Promise<void>)>(null);
  const catalogRefreshRef = useRef({
    refreshProducts,
    refreshMateriaPrima,
    refreshMateriaPrimaCache,
    refreshCombos,
    refreshCashDrawer,
    loadSettings: async () => {},
    loadNextSaleNumber: async () => {},
  });
  const [kdsSendFailed, setKdsSendFailed] = useState(false);
  const [kdsUncertainSales, setKdsUncertainSales] = useState<Sale[]>([]);
  const [productMinPrices, setProductMinPrices] = useState<
    Record<string, number>
  >({});
  const [sortedProducts, setSortedProducts] = useState<Product[]>([]);
  const [isLayoutLocked, setIsLayoutLocked] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [categoryOrder, setCategoryOrder] = useState<string[]>([]);
  const [nextSaleNumber, setNextSaleNumber] = useState<number | null>(null);
  const [kdsMode, setKdsMode] = useState<KdsMode>('off');
  const [kdsUrl, setKdsUrl] = useState('');
  const [deliveryChargeAmount, setDeliveryChargeAmount] = useState(0);
  const [freeDeliveryThreshold, setFreeDeliveryThreshold] = useState(0);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [selectedBurgerType, setSelectedBurgerType] = useState<'simple' | 'double' | 'triple' | null>(null);
  const [hiddenCategories, setHiddenCategories] = useState<string[]>([]);
  const [hideCombos, setHideCombos] = useState(false);
  const [showKdsPanel, setShowKdsPanel] = useState(false);
  const [kdsOrders, setKdsOrders] = useState<KDSOrder[]>([]);
  const [kdsConnectionStatus, setKdsConnectionStatus] = useState<
    'disconnected' | 'connecting' | 'connected' | 'error'
  >('disconnected');
  const kdsPollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const kdsWsRef = useRef<WebSocket | null>(null);
  const kdsWsReconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const kdsWsReconnectAttemptRef = useRef(0);
  const finishedOrdersRef = useRef<Set<string>>(new Set());
  const showKdsPanelRef = useRef(false);
  showKdsPanelRef.current = showKdsPanel;
  const kdsWatchingRef = useRef(false);
  const catalogEpochSeen = useRef(readCatalogEpoch());
  const catalogStampSeen = useRef(readCatalogStamp());

  // KDS inline ingredient editing state
  const [kdsEditingIngredients, setKdsEditingIngredients] = useState<{
    orderId: string;
    itemIndex: number;
  } | null>(null);

  // KDS address editing state
  const [kdsEditingAddress, setKdsEditingAddress] = useState<string | null>(
    null
  );
  const kdsAddressInputRef = useRef<HTMLInputElement>(null);

  // KDS mark as paid state
  const [kdsMarkingPaid, setKdsMarkingPaid] = useState<string | null>(null); // sale_number
  const [kdsMarkPaymentMethod, setKdsMarkPaymentMethod] = useState<
    'cash' | 'online' | 'card' | 'on_delivery'
  >('cash');
  const [kdsMarkCashReceived, setKdsMarkCashReceived] = useState(0);
  const [kdsMarkBillHistory, setKdsMarkBillHistory] = useState<number[]>([]);
  const [kdsUnpaidSales, setKdsUnpaidSales] = useState<Record<string, Sale>>(
    {}
  );
  const [kdsAddressValue, setKdsAddressValue] = useState('');

  // Ingredient customization modal state
  const [showIngredientModal, setShowIngredientModal] = useState(false);
  const [customizingProduct, setCustomizingProduct] = useState<Product | null>(
    null
  );
  const [ingredientsList, setIngredientsList] = useState<IngredientInfo[]>([]);

  // Combo customization modal state
  const [showComboModal, setShowComboModal] = useState(false);
  const [customizingCombo, setCustomizingCombo] = useState<Combo | null>(null);
  const [comboSelections, setComboSelections] = useState<ComboSelection[]>([]);
  const [comboSlotProducts, setComboSlotProducts] = useState<
    Record<string, Product[]>
  >({});
  const [comboPrice, setComboPrice] = useState(0);

  // Scheduled time for order
  const [scheduledTime, setScheduledTime] = useState<string>('');

  // Time validation helper
  const isValidTime = useCallback((time: string): boolean => {
    return isValidScheduledTime(time);
  }, []);

  // Format and validate time input
  const handleTimeChange = useCallback((value: string) => {
    setScheduledTime(formatScheduledTimeInput(value));
  }, []);

  // Customer info for order
  const customerNameRef = useRef('');
  const [customerNameReset, setCustomerNameReset] = useState(0);
  const resetCustomerName = useCallback(() => {
    customerNameRef.current = '';
    setCustomerNameReset((value) => value + 1);
  }, []);
  const onCustomerNameDraft = useCallback((value: string) => {
    customerNameRef.current = value;
  }, []);
  const [orderType, setOrderType] = useState<'pickup' | 'delivery'>('pickup');
  const [deliveryAddress, setDeliveryAddress] = useState('');

  // Editing order state
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);

  // Full-screen edit modal state
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingKdsOrder, setEditingKdsOrder] = useState<KDSOrder | null>(null);
  const [editModalItems, setEditModalItems] = useState<KDSOrderItem[]>([]);
  const [editOriginalItems, setEditOriginalItems] = useState<KDSOrderItem[]>([]);
  const [editScheduledTime, setEditScheduledTime] = useState<string>('');
  const [editCustomerName, setEditCustomerName] = useState<string>('');
  const [editOrderType, setEditOrderType] = useState<'pickup' | 'delivery'>(
    'pickup'
  );
  const [editDeliveryAddress, setEditDeliveryAddress] = useState('');
  const [editDeliveryCharge, setEditDeliveryCharge] = useState(0);

  // Edit ingredient sub-modal state (within edit order modal)
  const [editIngredientItemIndex, setEditIngredientItemIndex] = useState<
    number | null
  >(null);
  const [editIngredientsList, setEditIngredientsList] = useState<
    { name: string; removed: boolean }[]
  >([]);

  const activeCombos = useMemo(() => combos.filter((c) => c.active), [combos]);
  // State for sorted combos (for drag and drop)
  const [sortedCombos, setSortedCombos] = useState<Combo[]>([]);

  // Track combo stock availability
  const [comboStockStatus, setComboStockStatus] = useState<
    Record<string, boolean>
  >({});
  const [comboStockCounts, setComboStockCounts] = useState<
    Record<string, number>
  >({});

  // Track which products have removable ingredients
  const [
    productsWithRemovableIngredients,
    setProductsWithRemovableIngredients,
  ] = useState<Set<string>>(new Set());

  // Map product name to its removable ingredients
  const [productRemovableIngredients, setProductRemovableIngredients] =
    useState<Record<string, string[]>>({});

  const sensors = useSensors(
    useSensor(PointerSensor, POINTER_SENSOR_OPTIONS),
    useSensor(TouchSensor, TOUCH_SENSOR_OPTIONS),
    useSensor(KeyboardSensor, KEYBOARD_SENSOR_OPTIONS)
  );

  const loadSettings = useCallback(async () => {
    try {
      await db.init();
      const settings = await db.get<AppSettings>('app_settings', 'default');
      if (settings) {
        setIsLayoutLocked(settings.pos_layout_locked);
        if (settings.category_order) {
          setCategoryOrder(settings.category_order);
        }
        setKdsMode(resolveKdsMode(settings));
        setKdsUrl(settings.kds_url || '');
        setDeliveryChargeAmount(settings.delivery_charge || 0);
        setFreeDeliveryThreshold(settings.free_delivery_threshold || 0);
        setHiddenCategories(settings.hidden_categories || []);
        setHideCombos(settings.hide_combos || false);
      }
    } catch (error) {
      console.error('Error loading settings:', error);
    }
  }, []);

  const readEventModeForSale = async (): Promise<boolean> => {
    await db.init();
    assertImportUnlocked(db.databaseName);
    const settings = await db.get<AppSettings>('app_settings', 'default');
    return settings?.event_mode === true;
  };

  const posSnapshot = useMemo(
    () => snapshotFromCatalog(products, materiaPrima, productMPCache),
    [products, materiaPrima, productMPCache]
  );

  const cartStockLines = useCallback((items: CartItem[]): StockLine[] => {
    const lines: StockLine[] = [];
    for (const item of items) {
      if (item.isCombo && item.comboSelections) {
        for (let q = 0; q < item.quantity; q++) {
          for (const selection of item.comboSelections) {
            lines.push({
              productId: selection.productId,
              quantity: 1,
              removedIngredients: selection.removedIngredients,
              variableIngredients: selection.variableIngredients,
            });
          }
        }
      } else {
        lines.push({
          productId: item.id,
          quantity: item.quantity,
          removedIngredients: item.removedIngredients,
          variableIngredients: item.variableIngredients,
        });
      }
    }
    return lines;
  }, []);

  const loadStocks = useCallback(async () => {
    const materiaPrimaProducts = products.filter((p) => p.uses_materia_prima);

    if (materiaPrimaProducts.length === 0) {
      setProductStocks({});
      setProductStocksReady(true);
      return;
    }

    const snapshot = snapshotFromCatalog(
      products,
      materiaPrima,
      productMPCache
    );
    const entries = materiaPrimaProducts.map((product) => {
      const available = availableRecipeStock(product.id, snapshot);
      return [product.id, available] as const;
    });

    setProductStocks(Object.fromEntries(entries));
    setProductStocksReady(true);
  }, [products, materiaPrima, productMPCache]);

  // Calculate minimum prices for products with variable ingredients (using cache - sync)
  useEffect(() => {
    if (!products.length || productMPCache.size === 0) {
      setProductMinPrices({});
      return;
    }

    const minPrices: Record<string, number> = {};
    for (const product of products) {
      if (!product.uses_materia_prima) continue;

      const links = getProductMateriaPrimaCached(product.id);
      let additionalPrice = 0;

      for (const link of links) {
        if (link.is_variable && link.min_quantity && link.price_per_unit) {
          additionalPrice += link.min_quantity * link.price_per_unit;
        }
      }

      if (additionalPrice > 0) {
        minPrices[product.id] = product.price + additionalPrice;
      }
    }

    setProductMinPrices(minPrices);
  }, [products, productMPCache, getProductMateriaPrimaCached]);

  // Get display price including minimum variable ingredient costs
  const getDisplayPrice = useCallback(
    (product: Product) => {
      if (product.uses_materia_prima && productMinPrices[product.id]) {
        return productMinPrices[product.id];
      }
      return product.price;
    },
    [productMinPrices]
  );

  const getProductStock = useCallback(
    (product: Product) => {
      if (product.uses_materia_prima) {
        if (!productStocksReady) return 0;
        return productStocks[product.id] || 0;
      }
      return product.stock;
    },
    [productStocks, productStocksReady]
  );

  const defaultVariableIngredients = useCallback((
    productId: string
  ): VariableIngredientSelection[] => {
    return getProductMateriaPrimaCached(productId)
      .filter((link) => link.is_variable)
      .map((link) => {
        const mp = materiaPrima.find((item) => item.id === link.materia_prima_id);
        return {
          materia_prima_id: link.materia_prima_id,
          name: mp?.name || 'Desconocido',
          quantity: link.default_quantity ?? link.min_quantity ?? 1,
          unit_price: link.price_per_unit ?? 0,
        };
      });
  }, [getProductMateriaPrimaCached, materiaPrima]);

  const comboDisplayPrices = useMemo(() => {
    const prices: Record<string, number> = {};
    for (const combo of combos) {
      const slotProducts = combo.slots.flatMap((slot) =>
        Array.from({ length: slot.quantity }, () => slot.default_product_id)
      );
      const defaults = defaultComboSelectionsFromSlots(combo.slots, products).map(
        (part, index) => ({
          ...part,
          extra: slotProducts[index]
            ? variableIngredientExtra(defaultVariableIngredients(slotProducts[index]))
            : 0,
        })
      );
      prices[combo.id] = resolveComboUnitPrice(combo, defaults);
    }
    return prices;
  }, [combos, products, defaultVariableIngredients]);

  const productsById = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products]
  );
  const activeProducts = useMemo(
    () => sortedProducts.filter((p) => p.active),
    [sortedProducts]
  );
  const productsByCategory = useMemo(() => {
    const map = new Map<string, Product[]>();
    for (const product of activeProducts) {
      const list = map.get(product.category) || [];
      list.push(product);
      map.set(product.category, list);
    }
    return map;
  }, [activeProducts]);
  const handleProductCardAction = useCallback((product: Product) => {
    handleProductLongPressRef.current(product);
  }, []);
  const handleProductLongPressRef = useRef<(product: Product) => void>(() => {});

  const categories = useMemo(() => {
    const productCategories = Array.from(
      new Set(activeProducts.map((p) => p.category))
    ).filter((cat) => !hiddenCategories.includes(cat));
    const allCategories =
      activeCombos.length > 0 && !hideCombos
        ? [...productCategories, 'combos']
        : productCategories;
    return categoryOrder.length > 0
      ? [
          ...categoryOrder.filter((cat) => allCategories.includes(cat)),
          ...allCategories.filter((cat) => !categoryOrder.includes(cat)),
        ]
      : allCategories;
  }, [activeProducts, hiddenCategories, activeCombos, hideCombos, categoryOrder]);

  const addToCart = async (
    product: Product,
    removedIngredients: string[] = [],
    variableIngredients?: VariableIngredientSelection[]
  ) => {
    if (checkoutBusyRef.current) return;
    if (product.uses_materia_prima && !productStocksReady) {
      toast.error('Todavía se está cargando el stock');
      return;
    }
    const currentCart = cartRef.current;
    const removedKey = [...removedIngredients].sort().join(',');
    const variableKey = variableIngredients
      ? variableIngredients.map((v) => `${v.materia_prima_id}:${v.quantity}`).join(',')
      : '';
    const fullKey = `${removedKey}|${variableKey}`;

    // Find existing item with same product AND same customizations
    const proposedLines = [
      ...cartStockLines(currentCart),
      {
        productId: product.id,
        quantity: 1,
        removedIngredients,
        variableIngredients,
      },
    ];
    if (!cartCanFulfill(proposedLines, posSnapshot)) {
      toast.error(
        product.uses_materia_prima
          ? 'Materia prima insuficiente para este producto'
          : 'Stock insuficiente'
      );
      return;
    }

    // Calculate additional price from variable ingredients
    const variablePrice = variableIngredients
      ? variableIngredients.reduce(
          (sum, v) => sum + v.quantity * v.unit_price,
          0
        )
      : 0;

    setCart((prevCart) => {
      const nextLines = [
        ...cartStockLines(prevCart),
        {
          productId: product.id,
          quantity: 1,
          removedIngredients,
          variableIngredients,
        },
      ];
      if (!cartCanFulfill(nextLines, posSnapshot)) return prevCart;
      const prevExisting = prevCart.find((item) => {
        const itemRemovedKey = [...item.removedIngredients].sort().join(',');
        const itemVariableKey = item.variableIngredients
          ? item.variableIngredients.map((v) => `${v.materia_prima_id}:${v.quantity}`).join(',')
          : '';
        const itemFullKey = `${itemRemovedKey}|${itemVariableKey}`;
        return item.id === product.id && itemFullKey === fullKey;
      });

      if (prevExisting) {
        return prevCart.map((item) =>
          item.cartItemId === prevExisting.cartItemId
            ? { ...item, quantity: item.quantity + 1 }
            : item
        );
      }
      return [
        ...prevCart,
        {
          ...product,
          price: product.price + variablePrice, // Add variable ingredient price
          quantity: 1,
          cartItemId: crypto.randomUUID(),
          removedIngredients,
          variableIngredients,
        },
      ];
    });

    toast.success(`${product.name} agregado`);
  };

  // Handle long-press to open ingredient customization modal (using cache - sync)
  const handleProductLongPress = (product: Product) => {
    if (checkoutBusyRef.current) return;
    if (product.uses_materia_prima && productMPCache.size === 0) {
      toast.error('Todavía se está cargando el stock');
      return;
    }
    if (!product.uses_materia_prima) {
      // If product doesn't use materia prima, just add to cart
      addToCart(product);
      return;
    }

    // Get product's materia prima from cache
    const productMPs = getProductMateriaPrimaCached(product.id);

    if (productMPs.length === 0) {
      // No ingredients to customize, just add to cart
      addToCart(product);
      return;
    }

    // Filter removable or variable ingredients
    const customizableMPs = productMPs.filter(
      (pmp) => pmp.removable === true || pmp.is_variable === true
    );

    if (customizableMPs.length === 0) {
      // No customizable ingredients, just add to cart
      addToCart(product);
      return;
    }

    // Build ingredient list with names
    const ingredients: IngredientInfo[] = customizableMPs.map((pmp) => {
      const mp = materiaPrima.find((m) => m.id === pmp.materia_prima_id);
      return {
        id: pmp.materia_prima_id,
        name: mp?.name || 'Desconocido',
        removed: false,
        is_variable: pmp.is_variable,
        min_quantity: pmp.min_quantity,
        max_quantity: pmp.max_quantity,
        default_quantity: pmp.default_quantity,
        price_per_unit: pmp.price_per_unit,
        selected_quantity: pmp.default_quantity ?? 1,
      };
    });

    setIngredientsList(ingredients);
    setCustomizingProduct(product);
    setShowIngredientModal(true);
  };
  handleProductLongPressRef.current = handleProductLongPress;

  // Toggle ingredient removal in modal
  const toggleIngredient = (ingredientId: string) => {
    setIngredientsList((prev) =>
      prev.map((ing) =>
        ing.id === ingredientId ? { ...ing, removed: !ing.removed } : ing
      )
    );
  };

  // Update variable ingredient quantity
  const updateVariableIngredientQuantity = (
    ingredientId: string,
    delta: number
  ) => {
    setIngredientsList((prev) =>
      prev.map((ing) => {
        if (ing.id !== ingredientId || !ing.is_variable) return ing;
        const newQty = Math.max(
          ing.min_quantity ?? 0,
          Math.min(ing.max_quantity ?? 99, (ing.selected_quantity ?? 1) + delta)
        );
        return { ...ing, selected_quantity: newQty };
      })
    );
  };

  // Confirm customization and add to cart
  const confirmCustomization = () => {
    if (!customizingProduct) return;

    const removedIngredients = ingredientsList
      .filter((ing) => ing.removed && !ing.is_variable)
      .map((ing) => ing.name);

    // Collect variable ingredients
    const variableIngredients: VariableIngredientSelection[] = ingredientsList
      .filter((ing) => ing.is_variable && (ing.selected_quantity ?? 0) > 0)
      .map((ing) => ({
        materia_prima_id: ing.id,
        name: ing.name,
        quantity: ing.selected_quantity ?? ing.default_quantity ?? 1,
        unit_price: ing.price_per_unit ?? 0,
      }));

    addToCart(
      customizingProduct,
      removedIngredients,
      variableIngredients.length > 0 ? variableIngredients : undefined
    );

    // Reset modal state
    setShowIngredientModal(false);
    setCustomizingProduct(null);
    setIngredientsList([]);
  };

  // Cancel customization
  const cancelCustomization = () => {
    setShowIngredientModal(false);
    setCustomizingProduct(null);
    setIngredientsList([]);
  };

  // ===== COMBO FUNCTIONS =====

  const priceFromComboSelections = useCallback((
    combo: Combo,
    selections: ComboSelection[]
  ) =>
    resolveComboUnitPrice(
      combo,
      pricePartsFromComboSelections(selections, products)
    ), [products]);

  useEffect(() => {
    if (!customizingCombo) return;
    setComboPrice(priceFromComboSelections(customizingCombo, comboSelections));
  }, [comboSelections, customizingCombo, priceFromComboSelections]);

  // Open combo customization modal
  const openComboModal = useCallback((combo: Combo) => {
    if (checkoutBusyRef.current) return;
    if (!productStocksReady) {
      toast.error('Todavía se está cargando el stock');
      return;
    }
    setCustomizingCombo(combo);

    const slotProducts: Record<string, Product[]> = {};
    for (const slot of combo.slots) {
      slotProducts[slot.id] = slot.product_ids
        .map((productId) => productsById.get(productId))
        .filter((product): product is Product => Boolean(product && product.active));
    }
    setComboSlotProducts(slotProducts);

    const defaults = combo.slots.flatMap((slot) => {
      const product = productsById.get(slot.default_product_id);
      if (!product) return [];
      return Array.from({ length: slot.quantity }, () => ({
        slotId: slot.id,
        slotName: slot.name,
        productId: product.id,
        productName: product.name,
        productPrice: product.price,
        removedIngredients: [] as string[],
        variableIngredients: defaultVariableIngredients(product.id),
      }));
    });
    setComboSelections(defaults);
    setComboPrice(priceFromComboSelections(combo, defaults));

    setShowComboModal(true);
  }, [productsById, defaultVariableIngredients, priceFromComboSelections, productStocksReady]);

  // Update combo selection for a slot
  const updateComboSelection = (
    slotId: string,
    slotIndex: number,
    productId: string
  ) => {
    const slot = customizingCombo?.slots.find((s) => s.id === slotId);
    const product = comboSlotProducts[slotId]?.find((p) => p.id === productId);

    if (!slot || !product) return;

    const newSelections = [...comboSelections];
    // Find the selection for this slot at this index
    let count = 0;
    for (let i = 0; i < newSelections.length; i++) {
      if (newSelections[i].slotId === slotId) {
        if (count === slotIndex) {
          newSelections[i] = {
            ...newSelections[i],
            productId: product.id,
            productName: product.name,
            productPrice: product.price,
            removedIngredients: [],
            variableIngredients: defaultVariableIngredients(product.id),
          };
          break;
        }
        count++;
      }
    }

    setComboSelections(newSelections);

    if (customizingCombo) {
      setComboPrice(priceFromComboSelections(customizingCombo, newSelections));
    }
  };

  // Confirm combo and add to cart
  // Helper to create a signature for combo selections (for grouping identical combos)
  const getComboSelectionsSignature = (
    selections: ComboSelection[]
  ): string => {
    return selections
      .map((s) => {
        const removed = (s.removedIngredients || []).slice().sort().join(',');
        const variable = (s.variableIngredients || [])
          .map((item) => `${item.materia_prima_id}:${item.quantity}`)
          .join(',');
        return `${s.slotId}:${s.productId}:${removed}:${variable}`;
      })
      .join('|');
  };

  const confirmComboSelection = async () => {
    if (!customizingCombo) return;

    const currentPriceParts = pricePartsFromComboSelections(
      comboSelections,
      products
    );
    if (
      !calculatedFixedComboPriceIsSellable(customizingCombo, currentPriceParts)
    ) {
      toast.error(
        'El precio del combo con esta selección debe ser un número mayor a 0'
      );
      return;
    }

    // Calculate stock requirements per product (including this new combo)
    const stockRequirements = new Map<string, number>();

    // Add requirements from the new combo being added
    for (const selection of comboSelections) {
      const current = stockRequirements.get(selection.productId) || 0;
      stockRequirements.set(selection.productId, current + 1);
    }

    // Add requirements from existing cart items
    for (const cartItem of cart) {
      if (cartItem.isCombo && cartItem.comboSelections) {
        for (const sel of cartItem.comboSelections) {
          const current = stockRequirements.get(sel.productId) || 0;
          stockRequirements.set(sel.productId, current + cartItem.quantity);
        }
      } else if (!cartItem.isCombo) {
        const current = stockRequirements.get(cartItem.id) || 0;
        stockRequirements.set(cartItem.id, current + cartItem.quantity);
      }
    }

    const proposedCombo: CartItem = {
      id: customizingCombo.id,
      name: customizingCombo.name,
      price: 0,
      category: 'combos',
      stock: 0,
      active: true,
      production_cost: 0,
      uses_materia_prima: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      quantity: 1,
      cartItemId: 'preview',
      removedIngredients: [],
      isCombo: true,
      comboId: customizingCombo.id,
      comboName: customizingCombo.name,
      comboSelections,
    };
    if (!cartCanFulfill(cartStockLines([...cart, proposedCombo]), posSnapshot)) {
      toast.error('Stock insuficiente');
      return;
    }

    // Create signature for the new combo
    const newSignature = getComboSelectionsSignature(comboSelections);

    // Check if identical combo already exists in cart
    const existingCombo = cart.find(
      (item) =>
        item.isCombo &&
        item.comboId === customizingCombo.id &&
        item.comboSelections &&
        getComboSelectionsSignature(item.comboSelections) === newSignature
    );

    const confirmedPrice = priceFromComboSelections(
      customizingCombo,
      comboSelections
    );

    if (existingCombo) {
      // Increment quantity of existing combo
      setCart((prev) =>
        prev.map((item) =>
          item.cartItemId === existingCombo.cartItemId
            ? { ...item, quantity: item.quantity + 1 }
            : item
        )
      );
    } else {
      // Create a new combo cart item
      const comboCartItem: CartItem = {
        id: customizingCombo.id,
        name: customizingCombo.name,
        price: confirmedPrice,
        category: 'combos',
        stock: 999,
        active: true,
        production_cost: 0,
        uses_materia_prima: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        quantity: 1,
        cartItemId: `combo_${Date.now()}_${Math.random()
          .toString(36)
          .substr(2, 9)}`,
        removedIngredients: [],
        isCombo: true,
        comboId: customizingCombo.id,
        comboName: customizingCombo.name,
        comboSelections: comboSelections,
      };

      setCart((prev) => [...prev, comboCartItem]);
    }

    toast.success(`${customizingCombo.name} agregado`);

    // Reset modal state
    setShowComboModal(false);
    setCustomizingCombo(null);
    setComboSelections([]);
    setComboSlotProducts({});
    setComboPrice(0);
  };

  // Cancel combo customization
  const cancelComboSelection = () => {
    setShowComboModal(false);
    setCustomizingCombo(null);
    setComboSelections([]);
    setComboSlotProducts({});
    setComboPrice(0);
  };

  const removeFromCart = (cartItemId: string) => {
    setCart((prevCart) => {
      const newCart = prevCart.filter((item) => item.cartItemId !== cartItemId);

      if (newCart.length === 0) {
        setShowPayment(false);
        setCashReceived(0);
        setBillHistory([]);
        setPaymentMethod('cash');
      }

      return newCart;
    });
  };

  const updateQuantity = async (cartItemId: string, quantity: number) => {
    if (checkoutBusyRef.current) return;
    const currentCart = cartRef.current;
    const cartItem = currentCart.find((item) => item.cartItemId === cartItemId);
    if (!cartItem) return;

    if (quantity <= 0) {
      removeFromCart(cartItemId);
      return;
    }

    // For combo items, validate stock of all component products
    if (cartItem.isCombo && cartItem.comboSelections) {
      // Only check if quantity is increasing
      if (quantity > cartItem.quantity) {
        // Calculate stock requirements including the new quantity
        const stockRequirements = new Map<string, number>();

        // Add requirements from this combo with new quantity
        for (const sel of cartItem.comboSelections) {
          const current = stockRequirements.get(sel.productId) || 0;
          stockRequirements.set(sel.productId, current + quantity);
        }

        // Add requirements from other cart items
        for (const otherItem of cart) {
          if (otherItem.cartItemId === cartItemId) continue; // Skip current item

          if (otherItem.isCombo && otherItem.comboSelections) {
            for (const sel of otherItem.comboSelections) {
              const current = stockRequirements.get(sel.productId) || 0;
              stockRequirements.set(
                sel.productId,
                current + otherItem.quantity
              );
            }
          } else if (!otherItem.isCombo) {
            const current = stockRequirements.get(otherItem.id) || 0;
            stockRequirements.set(otherItem.id, current + otherItem.quantity);
          }
        }

        const proposedCart = currentCart.map((item) =>
          item.cartItemId === cartItemId ? { ...item, quantity } : item
        );
        if (!cartCanFulfill(cartStockLines(proposedCart), posSnapshot)) {
          toast.error('Stock insuficiente');
          return;
        }
      }
    } else {
      const proposedCart = currentCart.map((item) =>
        item.cartItemId === cartItemId ? { ...item, quantity } : item
      );
      if (!cartCanFulfill(cartStockLines(proposedCart), posSnapshot)) {
        toast.error(
          cartItem.uses_materia_prima
            ? 'Materia prima insuficiente para esta cantidad'
            : 'Stock insuficiente'
        );
        return;
      }
    }

    setCart((prevCart) =>
      prevCart.map((item) =>
        item.cartItemId === cartItemId ? { ...item, quantity } : item
      )
    );
  };

  const subtotalMinor = cartSubtotalMinor(cart);
  const subtotal = minorToPesosNumber(subtotalMinor);

  // Calculate delivery charge
  const isDeliveryFree =
    freeDeliveryThreshold > 0 &&
    subtotalMinor >= amountToMinor(freeDeliveryThreshold);
  const currentDeliveryCharge =
    orderType === 'delivery' && !isDeliveryFree ? deliveryChargeAmount : 0;
  const total = cartTotalPesos(cart, currentDeliveryCharge);
  const cashDue = cashDuePesos(total);

  const changeMinor = amountToMinor(cashReceived) - amountToMinor(cashDue);
  const change = minorToPesosNumber(changeMinor);

  const changeBreakdown = useMemo(() => {
    if (!showPayment || paymentMethod !== 'cash') return null;
    if (changeMinor < 0) return null;
    if (changeMinor === 0) return [];
    return findOptimalChange(change, cashBills);
  }, [showPayment, paymentMethod, changeMinor, change, cashBills]);

  const addCash = (amount: number) => {
    setCashReceived((prev) => prev + amount);
    setBillHistory((prevHistory) => [...prevHistory, amount]);
  };

  const undoLastBill = () => {
    setBillHistory((prevHistory) => {
      if (prevHistory.length === 0) return prevHistory;
      const lastBill = prevHistory[prevHistory.length - 1];
      setCashReceived((prevCash) => Math.max(0, prevCash - lastBill));
      return prevHistory.slice(0, -1);
    });
  };

  const resetCash = () => {
    setCashReceived(0);
    setBillHistory([]);
  };

  const sendToKDS = async (
    sale: Sale,
    automatic = true
  ): Promise<boolean> => {
    if (kdsMode === 'off') return true;
    try {
      const { sendSaleThroughQueue } = await import('../lib/kdsQueue');
      const result = await sendSaleThroughQueue(sale.id, fetch, { automatic });
      if (result.ok) {
        await fetchKdsOrders();
        return true;
      }
      if (result.uncertain) {
        setKdsSendFailed(true);
        void import('../lib/kdsQueue').then(async ({ listUncertainKdsSales }) => {
          setKdsUncertainSales(await listUncertainKdsSales());
        });
      }
      return false;
    } catch (error) {
      console.error('Error sending order to KDS:', error);
      return false;
    }
  };

  const pruneCompletedLocalKdsOrders = async () => {
    try {
      await db.init();
      const completed = await db.getAllByIndex<KDSOrder>(
        'kds_orders',
        'status',
        'completed'
      );
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      for (const order of completed) {
        const finishedAt = new Date(
          order.finished_at || order.created_at
        ).getTime();
        if (finishedAt < cutoff) {
          await db.delete('kds_orders', order.id);
          notifyLocalKdsChange();
        }
      }
    } catch (error) {
      console.error('Error pruning local KDS orders:', error);
    }
  };

  const sortKdsOrders = (orders: KDSOrder[]): KDSOrder[] => {
    return [...orders].sort((a, b) => {
      const aHasTime = !!a.scheduled_time;
      const bHasTime = !!b.scheduled_time;
      if (!aHasTime && bHasTime) return -1;
      if (aHasTime && !bHasTime) return 1;
      if (!aHasTime && !bHasTime) {
        return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      }
      return new Date(a.scheduled_time!).getTime() - new Date(b.scheduled_time!).getTime();
    });
  };

  const kdsFetchInFlight = useRef(false);
  const fetchKdsOrders = useCallback(async () => {
    if (kdsFetchInFlight.current) return;
    kdsFetchInFlight.current = true;
    try {
    // Read settings directly from IndexedDB to ensure we have the latest
    await db.init();
    const settings = await db.get<AppSettings>('app_settings', 'default');
    const mode = resolveKdsMode(settings);

    if (mode === 'off') {
      return;
    }

    if (mode === 'local') {
      try {
        const pending = await db.getAllByIndex<KDSOrder>(
          'kds_orders',
          'status',
          'pending'
        );
        const onDelivery = await db.getAllByIndex<KDSOrder>(
          'kds_orders',
          'status',
          'on_delivery'
        );
        const activeOrders = [...pending, ...onDelivery];
        const nextOrders = sortKdsOrders(activeOrders);
        setKdsOrders((prev) =>
          JSON.stringify(prev) === JSON.stringify(nextOrders) ? prev : nextOrders
        );
      } catch (error) {
        console.error('Error loading local KDS orders:', error);
      }
      return;
    }

    // Server mode
    const effectiveKdsUrl = settings?.kds_url || '';
    if (!effectiveKdsUrl) {
      return;
    }

    try {
      // Fetch pending and on_delivery orders
      const response = await fetch(
        `${effectiveKdsUrl}/api/orders?status=pending,on_delivery`
      );
      if (response.ok) {
        const data = await response.json();
        const orders: KDSOrder[] = (data.orders || []).filter(
          (order: KDSOrder) =>
            order.status === 'pending' || order.status === 'on_delivery'
        );

        // Check for newly completed orders
        orders.forEach((order) => {
          if (
            order.status === 'completed' &&
            !finishedOrdersRef.current.has(order.id)
          ) {
            finishedOrdersRef.current.add(order.id);
            // Auto-remove after 2 seconds
            setTimeout(() => {
              setKdsOrders((prev) => prev.filter((o) => o.id !== order.id));
              finishedOrdersRef.current.delete(order.id);
            }, 2000);
          }
        });

        const nextOrders = sortKdsOrders(orders);
        setKdsOrders((prev) =>
          JSON.stringify(prev) === JSON.stringify(nextOrders) ? prev : nextOrders
        );
      } else {
        console.error(
          'fetchKdsOrders: request failed',
          response.status,
          response.statusText
        );
        if (showKdsPanelRef.current) {
          toast.error(`Error al cargar pedidos: ${response.status}`);
        }
      }
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      console.error('Error fetching KDS orders:', errorMessage, error);
      if (showKdsPanelRef.current) {
        toast.error(`Error de conexión con KDS: ${errorMessage}`);
      }
    }
    } finally {
      kdsFetchInFlight.current = false;
    }
  }, []);

  // WebSocket connection for real-time KDS updates (server mode only)
  const connectKdsWebSocket = useCallback(async () => {
    // Read settings directly from IndexedDB
    await db.init();
    const settings = await db.get<AppSettings>('app_settings', 'default');
    const mode = resolveKdsMode(settings);

    if (mode !== 'server') {
      return;
    }

    const effectiveKdsUrl = settings?.kds_url || '';
    if (!effectiveKdsUrl) {
      return;
    }

    // Close existing connection if any
    if (kdsWsRef.current) {
      kdsWsRef.current.close();
    }

    // Convert HTTP URL to WebSocket URL
    const wsUrl = effectiveKdsUrl.replace(/^http/, 'ws');
    setKdsConnectionStatus('connecting');

    try {
      const ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        kdsWsReconnectAttemptRef.current = 0;
        setKdsConnectionStatus('connected');
        void syncThemeToKDS();
        void fetchKdsOrders();
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);

          if (data.type === 'new_order') {
            // Add new order if it's pending or on_delivery
            if (
              data.order.status === 'pending' ||
              data.order.status === 'on_delivery'
            ) {
              setKdsOrders((prev) => {
                // Avoid duplicates
                if (prev.some((o) => o.id === data.order.id)) {
                  return prev;
                }
                const newOrders = [data.order, ...prev];
                // Sort orders
                return newOrders.sort((a, b) => {
                  const aHasTime = !!a.scheduled_time;
                  const bHasTime = !!b.scheduled_time;
                  if (!aHasTime && bHasTime) return -1;
                  if (aHasTime && !bHasTime) return 1;
                  if (!aHasTime && !bHasTime) {
                    return (
                      new Date(a.created_at).getTime() -
                      new Date(b.created_at).getTime()
                    );
                  }
                  return (
                    new Date(a.scheduled_time!).getTime() -
                    new Date(b.scheduled_time!).getTime()
                  );
                });
              });
            }
          } else if (data.type === 'order_updated') {
            // Update order status
            setKdsOrders((prev) => {
              if (data.status === 'completed') {
                // Remove completed orders after brief delay
                setTimeout(() => {
                  setKdsOrders((p) => p.filter((o) => o.id !== data.orderId));
                }, 500);
              }
              return prev.map((order) =>
                order.id === data.orderId
                  ? { ...order, status: data.status }
                  : order
              );
            });
          } else if (data.type === 'order_full_update') {
            // Full order update (items, scheduled_time, etc.)
            setKdsOrders((prev) =>
              prev.map((order) =>
                order.id === data.order.id ? data.order : order
              )
            );
          } else if (data.type === 'order_deleted') {
            // Remove deleted order
            setKdsOrders((prev) =>
              prev.filter((order) => order.id !== data.orderId)
            );
          }
        } catch (error) {
          console.error('Error parsing KDS WebSocket message:', error);
        }
      };

      ws.onclose = () => {
        if (kdsWsRef.current !== ws) return;
        kdsWsRef.current = null;
        setKdsConnectionStatus('disconnected');
        // Progressive reconnect while the POS is still watching orders.
        // The 10 s poll keeps alerts alive while the socket is down.
        if (kdsWatchingRef.current) {
          const delay = kdsReconnectDelayMs(kdsWsReconnectAttemptRef.current);
          kdsWsReconnectAttemptRef.current += 1;
          kdsWsReconnectRef.current = setTimeout(() => {
            connectKdsWebSocket();
          }, delay);
        }
      };

      ws.onerror = (error) => {
        console.error('KDS WebSocket error:', error);
        setKdsConnectionStatus('error');
      };

      kdsWsRef.current = ws;
    } catch (error) {
      console.error('Error creating KDS WebSocket:', error);
    }
  }, [syncThemeToKDS, fetchKdsOrders]);

  const updateKdsOrderStatus = async (
    orderId: string,
    status: 'pending' | 'preparing' | 'on_delivery' | 'completed'
  ) => {
    const handleStatusUpdateSuccess = async () => {
      const kdsOrder = kdsOrders.find((o) => o.id === orderId);

      if (status === 'completed') {
        finishedOrdersRef.current.add(orderId);
        setTimeout(() => {
          setKdsOrders((prev) => prev.filter((o) => o.id !== orderId));
          finishedOrdersRef.current.delete(orderId);
        }, 2000);

        if (kdsOrder && kdsOrder.order_type === 'delivery') {
          try {
            await db.init();
            const matchingSale = await db.getByIndex<Sale>(
              'sales',
              'sale_number',
              kdsOrder.sale_number
            );
            if (matchingSale) {
              await markSaleDeliveredByNumber(matchingSale.sale_number);
            }
          } catch (error) {
            console.error('Error updating sale delivered_at:', error);
          }
        }
      }
      setKdsOrders((prev) =>
        prev.map((order) =>
          order.id === orderId
            ? {
                ...order,
                status,
                finished_at:
                  status === 'completed'
                    ? new Date().toISOString()
                    : undefined,
              }
            : order
        )
      );
    };

    if (kdsMode === 'local') {
      try {
        await db.init();
        const order = await db.get<KDSOrder>('kds_orders', orderId);
        if (order) {
          await db.put('kds_orders', {
            ...order,
            status,
            finished_at: status === 'completed' ? new Date().toISOString() : undefined,
          });
          notifyLocalKdsChange();
        }
        await handleStatusUpdateSuccess();
      } catch (error) {
        console.error('Error updating local KDS order status:', error);
      }
      return;
    }

    // Server mode
    if (!kdsUrl) return;

    try {
      const response = await fetch(`${kdsUrl}/api/orders/${orderId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });

      if (response.ok) {
        await handleStatusUpdateSuccess();
      }
    } catch (error) {
      console.error('Error updating KDS order status:', error);
      toast.error('Error al actualizar el estado del pedido');
    }
  };

  // Toggle ingredient for a KDS order item inline
  const toggleKdsOrderIngredient = async (
    orderId: string,
    itemIndex: number,
    ingredientName: string
  ) => {
    const order = kdsOrders.find((o) => o.id === orderId);
    if (!order) return;

    const item = order.items[itemIndex];
    if (!item) return;

    const newItems = applyGroupedIngredientToggle(
      order.items,
      itemIndex,
      ingredientName
    );

    setKdsOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, items: newItems } : o))
    );

    if (kdsMode === 'local') {
      try {
        await db.init();
        const existing = await db.get<KDSOrder>('kds_orders', orderId);
        if (existing) {
          await db.put('kds_orders', { ...existing, items: newItems });
          notifyLocalKdsChange();
        }
        await syncQuickKdsEditToSale(order.sale_number, newItems);
      } catch (error) {
        setKdsOrders((prev) => prev.map((o) => (o.id === orderId ? order : o)));
        console.error('Error updating local KDS order ingredients:', error);
        toast.error('Error al actualizar ingredientes');
      }
      return;
    }

    // Server mode
    if (!kdsUrl) return;
    try {
      const response = await fetch(`${kdsUrl}/api/orders/${orderId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: newItems,
          total: order.total,
        }),
      });

      if (!response.ok) {
        setKdsOrders((prev) => prev.map((o) => (o.id === orderId ? order : o)));
        toast.error('Error al actualizar ingredientes');
      } else {
        await syncQuickKdsEditToSale(order.sale_number, newItems);
      }
    } catch (error) {
      setKdsOrders((prev) => prev.map((o) => (o.id === orderId ? order : o)));
      console.error('Error updating KDS order ingredients:', error);
      toast.error('Error al actualizar ingredientes');
    }
  };

  const syncQuickKdsEditToSale = async (
    saleNumber: string,
    items: KDSOrderItem[]
  ) => {
    const sale = await db.getByIndex<Sale>('sales', 'sale_number', saleNumber);
    if (!sale) return;
    const saleItems = await db.getAllByIndex<SaleItem>('sale_items', 'sale_id', sale.id);
    for (const saleItem of saleItems) {
      const match = items.find((item) =>
        saleItem.line_id
          ? item.line_id === saleItem.line_id
          : item.product_name === saleItem.product_name &&
            (item.combo_instance_id || null) === (saleItem.combo_instance_id || null)
      );
      if (!match) continue;
      await db.put('sale_items', {
        ...saleItem,
        removed_ingredients: match.removed_ingredients || [],
      });
    }
  };

  // Update KDS order address
  const updateKdsOrderAddress = async (orderId: string, newAddress: string) => {
    const order = kdsOrders.find((o) => o.id === orderId);
    if (!order) return;

    const trimmedAddress = newAddress.trim();
    if (order.order_type === 'delivery' && !trimmedAddress) {
      toast.error('La dirección de entrega es obligatoria');
      return;
    }

    if (kdsMode === 'local') {
      try {
        await db.init();
        const sale = await db.getByIndex<Sale>('sales', 'sale_number', order.sale_number);
        if (!sale) throw new Error('Venta no encontrada');
        await updateSaleMeta({
          saleId: sale.id,
          deliveryAddress: trimmedAddress,
          orderType: sale.order_type || 'delivery',
          kdsOrder: order,
          writeLocalKds: true,
          rereadLocalKds: true,
          preserveKdsSync: true,
        });
        setKdsOrders((prev) =>
          prev.map((o) =>
            o.id === orderId ? { ...o, delivery_address: trimmedAddress } : o
          )
        );
        toast.success('Dirección actualizada');
        setKdsEditingAddress(null);
      } catch (error) {
        console.error('Error updating local KDS order address:', error);
        toast.error(
          error instanceof Error && error.message
            ? error.message
            : 'Error al actualizar dirección'
        );
      }
      return;
    }

    // Server mode
    if (!kdsUrl) return;
    try {
      const response = await fetch(`${kdsUrl}/api/orders/${orderId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          delivery_address: trimmedAddress,
        }),
      });

      if (!response.ok) {
        toast.error('Error al actualizar dirección');
        return;
      }
      const sale = await db.getByIndex<Sale>('sales', 'sale_number', order.sale_number);
      if (sale) {
        await updateSaleMeta({
          saleId: sale.id,
          deliveryAddress: trimmedAddress,
          orderType: sale.order_type || 'delivery',
        });
      }
      setKdsOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? { ...o, delivery_address: trimmedAddress } : o
        )
      );
      toast.success('Dirección actualizada');
      setKdsEditingAddress(null);
    } catch (error) {
      console.error('Error updating KDS order address:', error);
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : 'Error al actualizar dirección'
      );
    }
  };

  const loadOrderForEdit = async (order: KDSOrder) => {
    try {
      const items = order.items.map((item) => ({
        ...item,
        removed_ingredients: [...(item.removed_ingredients || [])],
      }));
      const originalItems = items.map((item) => ({
        ...item,
        removed_ingredients: [...(item.removed_ingredients || [])],
      }));

      setEditingKdsOrder(order);
      setEditModalItems(items);
      setEditOriginalItems(originalItems);

      // Set scheduled time if exists
      if (order.scheduled_time) {
        const scheduledDate = new Date(order.scheduled_time);
        const hours = scheduledDate.getHours().toString().padStart(2, '0');
        const minutes = scheduledDate.getMinutes().toString().padStart(2, '0');
        setEditScheduledTime(`${hours}:${minutes}`);
      } else {
        setEditScheduledTime('');
      }

      // Set customer name, order type, and delivery address
      setEditCustomerName(order.customer_name || '');
      setEditOrderType(order.order_type || 'pickup');
      setEditDeliveryAddress(order.delivery_address || '');
      const sale = await db.getByIndex<Sale>(
        'sales',
        'sale_number',
        order.sale_number
      );
      setEditDeliveryCharge(sale?.delivery_charge || 0);

      // Open edit modal
      setShowEditModal(true);
    } catch (error) {
      console.error('Error loading order for edit:', error);
      toast.error('Error al cargar el pedido');
    }
  };

  const closeEditModal = () => {
    setShowEditModal(false);
    setEditingKdsOrder(null);
    setEditModalItems([]);
    setEditOriginalItems([]);
    setEditScheduledTime('');
    setEditCustomerName('');
    setEditOrderType('pickup');
    setEditDeliveryAddress('');
    setEditDeliveryCharge(0);
  };

  const updateEditItemQuantity = (index: number, delta: number) => {
    setEditModalItems((prev) => {
      const current = prev[index];
      if (!current) return prev;
      if (current.combo_instance_id || current.combo_name) {
        if (delta >= 0) return prev;
        const instance = current.combo_instance_id;
        if (instance) {
          return prev.filter((item) => item.combo_instance_id !== instance);
        }
        let start = index;
        let end = index;
        if (current.combo_slot_index === undefined) {
          while (
            start > 0 &&
            prev[start - 1].combo_name === current.combo_name &&
            !prev[start - 1].combo_instance_id
          ) {
            start -= 1;
          }
          while (
            end < prev.length - 1 &&
            prev[end + 1].combo_name === current.combo_name &&
            !prev[end + 1].combo_instance_id
          ) {
            end += 1;
          }
        } else {
          while (start > 0) {
            const previous = prev[start - 1];
            const here = prev[start];
            if (
              previous.combo_instance_id ||
              previous.combo_name !== current.combo_name ||
              (previous.combo_slot_index ?? 0) >= (here.combo_slot_index ?? 0)
            ) {
              break;
            }
            start -= 1;
          }
          while (end < prev.length - 1) {
            const next = prev[end + 1];
            const here = prev[end];
            if (
              next.combo_instance_id ||
              next.combo_name !== current.combo_name ||
              (next.combo_slot_index ?? 0) <= (here.combo_slot_index ?? 0)
            ) {
              break;
            }
            end += 1;
          }
        }
        return prev.filter((_, itemIndex) => itemIndex < start || itemIndex > end);
      }
      const newItems = [...prev];
      const newQty = current.quantity + delta;
      if (newQty < 1) {
        newItems.splice(index, 1);
      } else {
        newItems[index] = { ...current, quantity: newQty };
      }
      return newItems;
    });
  };

  const saveOrderEdit = async () => {
    if (!editingKdsOrder) return;
    if (editScheduledTime && !isValidScheduledTime(editScheduledTime)) return;
    if (editOrderType === 'delivery' && !editDeliveryAddress.trim()) {
      toast.error('La dirección de entrega es obligatoria');
      return;
    }

    try {
      await db.init();
      const sale = await db.getByIndex<Sale>(
        'sales',
        'sale_number',
        editingKdsOrder.sale_number
      );
      if (!sale) throw new Error('Venta no encontrada');

      const saleItems = await db.getAllByIndex<SaleItem>(
        'sale_items',
        'sale_id',
        sale.id
      );

      let scheduledTimeISO: string | null = null;
      if (editScheduledTime) {
        const today = new Date();
        const [hours, minutes] = editScheduledTime.split(':').map(Number);
        today.setHours(hours, minutes, 0, 0);
        if (today < new Date()) {
          today.setDate(today.getDate() + 1);
        }
        scheduledTimeISO = today.toISOString();
      }

      const plan = planSaleEdit(saleItems, editModalItems, editOriginalItems);
      if (plan.kind === 'rejected') {
        throw new Error(plan.message);
      }

      const keptTotal = sale.total_amount;
      const persistedKdsItems: KDSOrderItem[] = saleItems.map((item) => ({
        line_id: item.line_id,
        product_id: item.product_id,
        product_name: item.product_name,
        product_price: item.product_price,
        quantity: item.quantity,
        removed_ingredients: item.removed_ingredients || [],
        combo_name: item.combo_name || null,
        combo_instance_id: item.combo_instance_id || null,
        combo_slot_index: item.combo_slot_index,
        combo_unit_price: item.combo_unit_price,
        category: item.category,
        variable_ingredients: item.variable_ingredients || null,
      }));
      const kdsItemsForSave =
        plan.kind === 'metadata' ? persistedKdsItems : editModalItems;
      const nextItems = plan.kind === 'items' ? plan.items : [];
      const editedTotal =
        plan.kind === 'metadata'
          ? keptTotal
          : editSaleTotal(nextItems, sale.delivery_charge || 0);

      const kdsOrder: KDSOrder = {
        ...editingKdsOrder,
        items: kdsItemsForSave,
        total: editedTotal,
        scheduled_time: scheduledTimeISO || undefined,
        customer_name: editCustomerName || undefined,
        order_type: editOrderType,
        delivery_address:
          editOrderType === 'delivery'
            ? editDeliveryAddress || undefined
            : undefined,
      };

      if (plan.kind === 'metadata') {
        await updateSaleMeta({
          saleId: sale.id,
          scheduledTime: scheduledTimeISO,
          customerName: editCustomerName || null,
          orderType: editOrderType,
          deliveryAddress:
            editOrderType === 'delivery' ? editDeliveryAddress || null : null,
          kdsOrder,
          writeLocalKds: kdsMode === 'local',
        });
      } else {
        await applySaleEdit({
          saleId: sale.id,
          items: plan.items,
          scheduledTime: scheduledTimeISO,
          customerName: editCustomerName || null,
          orderType: editOrderType,
          deliveryAddress:
            editOrderType === 'delivery' ? editDeliveryAddress || null : null,
          kdsOrder,
          writeLocalKds: kdsMode === 'local',
        });
      }

      const buildCurrentEditPayload = async () => {
        const current = await readPersistedSaleForKds(sale.id);
        if (!current) throw new Error('Venta no encontrada');
        const orderId =
          persistedKdsOrderId(current.sale) ||
          usableKdsOrderId(editingKdsOrder.id);
        return {
          orderId: orderId || '',
          blocked: saleBlocksRepeatKdsPost(current.sale) || !orderId,
          payload: {
            items: current.items.map((item) => ({
              line_id: item.line_id,
              product_id: item.product_id,
              product_name: item.product_name,
              product_price: item.product_price,
              quantity: item.quantity,
              removed_ingredients: item.removed_ingredients || [],
              combo_name: item.combo_name || null,
              combo_instance_id: item.combo_instance_id || null,
              combo_slot_index: item.combo_slot_index,
              combo_unit_price: item.combo_unit_price,
              category: item.category,
              variable_ingredients: item.variable_ingredients || null,
            })),
            total: current.sale.total_amount,
            scheduled_time: current.sale.scheduled_time || null,
            customer_name: current.sale.customer_name || null,
            order_type: current.sale.order_type || null,
            delivery_address:
              current.sale.order_type === 'delivery'
                ? current.sale.delivery_address || null
                : null,
          },
        };
      };

      if (kdsMode === 'server') {
        if (!kdsUrl) throw new Error('KDS sin URL');
        const currentEdit = await buildCurrentEditPayload();
        if (currentEdit.blocked) {
          toast.error(KDS_POST_WITHOUT_ID_MESSAGE);
          setKdsSendFailed(true);
          closeEditModal();
          return;
        }
        const synced = await putKdsOrderEdit(
          kdsUrl,
          currentEdit.orderId,
          currentEdit.payload
        );
        if (!synced) {
          toast.error(
            'El pedido se actualizó en la caja, pero no llegó a cocina. Reintentá el envío.'
          );
          setKdsSendFailed(true);
          kdsRetryRef.current = async () => {
            const latest = await buildCurrentEditPayload();
            if (latest.blocked) {
              toast.error(KDS_POST_WITHOUT_ID_MESSAGE);
              return;
            }
            const retried = await putKdsOrderEdit(
              kdsUrl,
              latest.orderId,
              latest.payload
            );
            if (!retried) {
              toast.error('El pedido no llegó a cocina');
              return;
            }
            await markSaleKdsSync(sale.id, 'synced', latest.orderId);
            setKdsSendFailed(false);
            kdsRetryRef.current = null;
            toast.success('El pedido llegó a cocina');
          };
          closeEditModal();
          await refreshProducts();
          await refreshMateriaPrima();
          return;
        }
        await markSaleKdsSync(sale.id, 'synced', editingKdsOrder.id);
      } else {
        await markSaleKdsSync(sale.id, 'synced', editingKdsOrder.id);
      }

      toast.success(`Pedido #${editingKdsOrder.sale_number} actualizado`);
      closeEditModal();
      fetchKdsOrders();
      await refreshProducts();
      await refreshMateriaPrima();
    } catch (error) {
      console.error('Error saving order edit:', error);
      toast.error(
        error instanceof Error ? error.message : 'Error al guardar los cambios'
      );
    }
  };

  // Get available ingredients for a product by name (for edit modal)
  const getRemovableIngredientsForProduct = (productName: string): string[] => {
    return productRemovableIngredients[productName] || [];
  };

  // Open ingredient sub-modal for an item in the edit modal
  const openEditIngredientModal = (itemIndex: number) => {
    const item = editModalItems[itemIndex];
    const removableIngredients = getRemovableIngredientsForProduct(
      item.product_name
    );

    if (removableIngredients.length === 0) {
      toast.info('Este producto no tiene ingredientes removibles');
      return;
    }

    const ingredientsList = removableIngredients.map((name) => ({
      name,
      removed: (item.removed_ingredients || []).includes(name),
    }));

    setEditIngredientItemIndex(itemIndex);
    setEditIngredientsList(ingredientsList);
  };

  // Toggle ingredient in the sub-modal
  const toggleEditIngredient = (ingredientName: string) => {
    setEditIngredientsList((prev) =>
      prev.map((ing) =>
        ing.name === ingredientName ? { ...ing, removed: !ing.removed } : ing
      )
    );
  };

  // Confirm ingredient changes and close sub-modal
  const confirmEditIngredients = () => {
    if (editIngredientItemIndex === null) return;

    const removedIngredients = editIngredientsList
      .filter((ing) => ing.removed)
      .map((ing) => ing.name);

    setEditModalItems((prev) => {
      const newItems = [...prev];
      newItems[editIngredientItemIndex] = {
        ...newItems[editIngredientItemIndex],
        removed_ingredients: removedIngredients,
      };
      return newItems;
    });

    setEditIngredientItemIndex(null);
    setEditIngredientsList([]);
  };

  // Cancel ingredient editing sub-modal
  const cancelEditIngredients = () => {
    setEditIngredientItemIndex(null);
    setEditIngredientsList([]);
  };

  const cancelEdit = () => {
    setEditingOrderId(null);
    setCart([]);
    setScheduledTime('');
    resetCustomerName();
    setOrderType('pickup');
    setDeliveryAddress('');
    setCashReceived(0);
    setBillHistory([]);
    setPaymentMethod('cash');
    setShowPayment(false);
  };

  const completeSale = async () => {
    if (checkoutBusyRef.current || cartRef.current.length === 0) return;
    checkoutBusyRef.current = true;

    if (paymentMethod === 'cash') {
      if (cashReceived < cashDuePesos(total)) {
        checkoutBusyRef.current = false;
        return;
      }
      if (change > 0 && !changeBreakdown) {
        toast.error(
          'No se puede dar cambio exacto con los billetes disponibles'
        );
        checkoutBusyRef.current = false;
        return;
      }
    }

    setProcessing(true);
    try {
      let skipMateriaPrimaDeduction = false;
      try {
        skipMateriaPrimaDeduction = await readEventModeForSale();
      } catch (error) {
        console.error('Error reading event mode:', error);
        toast.error(
          error instanceof Error && error.message === 'Hay una importación en curso'
            ? error.message
            : 'No se pudo leer el Modo Evento. Reintentá la venta.'
        );
        return;
      }

      // Build items array, expanding combos into individual products
      const items: {
        product_id: string;
        product_name: string;
        product_price: number;
        production_cost: number;
        quantity: number;
        removedIngredients: string[];
        category: string;
        combo_name?: string;
        combo_instance_id?: string;
        combo_slot_index?: number;
        combo_unit_price?: number;
        variableIngredients?: VariableIngredientSelection[];
      }[] = [];

      for (const cartItem of cart) {
        if (cartItem.isCombo && cartItem.comboSelections) {
          // Expand combo into individual products for each quantity
          for (let q = 0; q < cartItem.quantity; q++) {
            // Generate unique instance ID for this combo instance
            const comboInstanceId = `${cartItem.cartItemId}-${q}`;
            for (
              let selIndex = 0;
              selIndex < cartItem.comboSelections.length;
              selIndex++
            ) {
              const selection = cartItem.comboSelections[selIndex];
              const comboProduct = products.find(
                (p) => p.id === selection.productId
              );
              items.push({
                product_id: selection.productId,
                product_name: selection.productName,
                product_price: selection.productPrice,
                production_cost: comboProduct?.production_cost || 0,
                quantity: 1,
                removedIngredients: selection.removedIngredients || [],
                category: comboProduct?.category || 'otros',
                combo_name: cartItem.comboName,
                combo_instance_id: comboInstanceId,
                combo_slot_index: selIndex,
                combo_unit_price: cartItem.price, // Store actual combo price
                variableIngredients: selection.variableIngredients,
              });
            }
          }
        } else {
          // Regular product
          items.push({
            product_id: cartItem.id,
            product_name: cartItem.name,
            product_price: cartItem.price,
            production_cost: cartItem.production_cost,
            quantity: cartItem.quantity,
            removedIngredients: cartItem.removedIngredients || [],
            category: cartItem.category,
            variableIngredients: cartItem.variableIngredients,
          });
        }
      }

      // Convert scheduled time to ISO format if set
      let scheduledTimeISO: string | undefined;
      if (scheduledTime) {
        const today = new Date();
        const [hours, minutes] = scheduledTime.split(':').map(Number);
        today.setHours(hours, minutes, 0, 0);
        // If the time is in the past, assume it's for tomorrow
        if (today < new Date()) {
          today.setDate(today.getDate() + 1);
        }
        scheduledTimeISO = today.toISOString();
      }

      if (orderType === 'delivery' && !deliveryAddress.trim()) {
        toast.error('La dirección de entrega es obligatoria');
        return;
      }

      if (!checkoutAttemptRef.current) {
        checkoutAttemptRef.current = crypto.randomUUID();
      }

      const checkoutItems = toCheckoutItems(items);
      const saleData = await checkoutSale({
        checkoutId: checkoutAttemptRef.current,
        items: checkoutItems,
        paymentMethod,
        cashReceived: paymentMethod === 'cash' ? cashReceived : undefined,
        billHistory: paymentMethod === 'cash' ? billHistory : undefined,
        changeBreakdown:
          paymentMethod === 'cash' ? changeBreakdown || undefined : undefined,
        scheduledTime: scheduledTimeISO,
        customerName: customerNameRef.current || undefined,
        orderType,
        deliveryAddress:
          orderType === 'delivery' ? deliveryAddress || undefined : undefined,
        deliveryCharge:
          currentDeliveryCharge > 0 ? currentDeliveryCharge : undefined,
        eventMode: skipMateriaPrimaDeduction,
      });
      checkoutAttemptRef.current = null;

      const soldIds = new Set(cart.map((item) => item.cartItemId));
      setCart((prev) => prev.filter((item) => !soldIds.has(item.cartItemId)));
      setCashReceived(0);
      setShowPayment(false);
      setPaymentMethod('cash');
      setBillHistory([]);
      setScheduledTime('');
      resetCustomerName();
      setOrderType('pickup');
      setDeliveryAddress('');
      setNextSaleNumber((prev) => (prev !== null ? prev + 1 : prev));
      toast.success(
        editingOrderId ? '¡Pedido actualizado!' : '¡Venta completada!'
      );

      if (saleData.stock_deductions) {
        applyLocalProductDeductions(saleData.stock_deductions);
        applyLocalMateriaDeductions(saleData.stock_deductions);
      }

      void sendToKDS(saleData).then((sentToKds) => {
        if (!sentToKds) {
          setKdsSendFailed(true);
          kdsRetryRef.current = async () => {
            const retried = await sendToKDS(saleData, false);
            if (retried) {
              setKdsSendFailed(false);
              kdsRetryRef.current = null;
              toast.success('El pedido llegó a cocina');
            } else {
              toast.error('El pedido no llegó a cocina');
            }
          };
          toast.error('La venta se guardó. El pedido a cocina sigue en cola.');
        } else {
          setKdsSendFailed(false);
        }
      });

      if (!saleData.stock_deductions) {
        await refreshProducts();
        await refreshMateriaPrima();
      }
      if (paymentMethod === 'cash') {
        await refreshCashDrawer();
      }

      if (editingOrderId) {
        await updateKdsOrderStatus(editingOrderId, 'completed');
        setEditingOrderId(null);
      }
    } catch (error) {
      console.error('Error completing sale:', error);
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : 'Error al completar la venta'
      );
    } finally {
      checkoutBusyRef.current = false;
      setProcessing(false);
      catalogEpochSeen.current = readCatalogEpoch();
      catalogStampSeen.current = readCatalogStamp();
    }
  };

  // Send order without payment
  const sendUnpaid = async () => {
    if (checkoutBusyRef.current || cartRef.current.length === 0) return;
    checkoutBusyRef.current = true;

    setProcessing(true);
    try {
      let skipMateriaPrimaDeduction = false;
      try {
        skipMateriaPrimaDeduction = await readEventModeForSale();
      } catch (error) {
        console.error('Error reading event mode:', error);
        toast.error(
          error instanceof Error && error.message === 'Hay una importación en curso'
            ? error.message
            : 'No se pudo leer el Modo Evento. Reintentá el envío.'
        );
        return;
      }

      // Build items array, expanding combos into individual products
      const items: {
        product_id: string;
        product_name: string;
        product_price: number;
        production_cost: number;
        quantity: number;
        removedIngredients: string[];
        category: string;
        combo_name?: string;
        combo_instance_id?: string;
        combo_slot_index?: number;
        combo_unit_price?: number;
        variableIngredients?: VariableIngredientSelection[];
      }[] = [];

      for (const cartItem of cart) {
        if (cartItem.isCombo && cartItem.comboSelections) {
          for (let q = 0; q < cartItem.quantity; q++) {
            const comboInstanceId = `${cartItem.cartItemId}-${q}`;
            for (
              let selIndex = 0;
              selIndex < cartItem.comboSelections.length;
              selIndex++
            ) {
              const selection = cartItem.comboSelections[selIndex];
              const comboProduct = products.find(
                (p) => p.id === selection.productId
              );
              items.push({
                product_id: selection.productId,
                product_name: selection.productName,
                product_price: selection.productPrice,
                production_cost: comboProduct?.production_cost || 0,
                quantity: 1,
                removedIngredients: selection.removedIngredients || [],
                category: comboProduct?.category || 'otros',
                combo_name: cartItem.comboName,
                combo_instance_id: comboInstanceId,
                combo_slot_index: selIndex,
                combo_unit_price: cartItem.price, // Store actual combo price
                variableIngredients: selection.variableIngredients,
              });
            }
          }
        } else {
          items.push({
            product_id: cartItem.id,
            product_name: cartItem.name,
            product_price: cartItem.price,
            production_cost: cartItem.production_cost,
            quantity: cartItem.quantity,
            removedIngredients: cartItem.removedIngredients || [],
            category: cartItem.category,
            variableIngredients: cartItem.variableIngredients,
          });
        }
      }

      // Convert scheduled time to ISO format if set
      let scheduledTimeISO: string | undefined;
      if (scheduledTime) {
        const today = new Date();
        const [hours, minutes] = scheduledTime.split(':').map(Number);
        today.setHours(hours, minutes, 0, 0);
        if (today < new Date()) {
          today.setDate(today.getDate() + 1);
        }
        scheduledTimeISO = today.toISOString();
      }

      if (orderType === 'delivery' && !deliveryAddress.trim()) {
        toast.error('La dirección de entrega es obligatoria');
        return;
      }

      if (!checkoutAttemptRef.current) {
        checkoutAttemptRef.current = crypto.randomUUID();
      }

      const checkoutItems = toCheckoutItems(items);
      const saleData = await checkoutSale({
        checkoutId: checkoutAttemptRef.current,
        items: checkoutItems,
        paymentMethod: 'unpaid',
        scheduledTime: scheduledTimeISO,
        customerName: customerNameRef.current || undefined,
        orderType,
        deliveryAddress:
          orderType === 'delivery' ? deliveryAddress || undefined : undefined,
        deliveryCharge:
          currentDeliveryCharge > 0 ? currentDeliveryCharge : undefined,
        eventMode: skipMateriaPrimaDeduction,
      });
      checkoutAttemptRef.current = null;

      const soldIds = new Set(cart.map((item) => item.cartItemId));
      setCart((prev) => prev.filter((item) => !soldIds.has(item.cartItemId)));
      setCashReceived(0);
      setShowPayment(false);
      setPaymentMethod('cash');
      setBillHistory([]);
      setScheduledTime('');
      resetCustomerName();
      setOrderType('pickup');
      setDeliveryAddress('');
      setNextSaleNumber((prev) => (prev !== null ? prev + 1 : prev));
      toast.success('¡Pedido enviado sin pago!');

      if (saleData.stock_deductions) {
        applyLocalProductDeductions(saleData.stock_deductions);
        applyLocalMateriaDeductions(saleData.stock_deductions);
      }

      void sendToKDS(saleData).then((sentToKds) => {
        if (!sentToKds) {
          setKdsSendFailed(true);
          kdsRetryRef.current = async () => {
            const retried = await sendToKDS(saleData, false);
            if (retried) {
              setKdsSendFailed(false);
              kdsRetryRef.current = null;
              toast.success('El pedido llegó a cocina');
            } else {
              toast.error('El pedido no llegó a cocina');
            }
          };
          toast.error('El pedido se guardó. El envío a cocina sigue en cola.');
        } else {
          setKdsSendFailed(false);
        }
      });

      if (!saleData.stock_deductions) {
        await refreshProducts();
        await refreshMateriaPrima();
      }
    } catch (error) {
      console.error('Error sending unpaid order:', error);
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : 'Error al enviar el pedido'
      );
    } finally {
      checkoutBusyRef.current = false;
      setProcessing(false);
      catalogEpochSeen.current = readCatalogEpoch();
      catalogStampSeen.current = readCatalogStamp();
    }
  };

  const cancelPayment = () => {
    setCashReceived(0);
    setShowPayment(false);
    setPaymentMethod('cash');
    setBillHistory([]);
  };

  // KDS Mark as Paid functions
  const kdsMarkChange = useMemo(() => {
    if (!kdsMarkingPaid) return 0;
    const sale = kdsUnpaidSales[kdsMarkingPaid];
    if (!sale) return 0;
    return minorToPesosNumber(
      amountToMinor(kdsMarkCashReceived) - amountToMinor(cashDuePesos(sale.total_amount))
    );
  }, [kdsMarkingPaid, kdsMarkCashReceived, kdsUnpaidSales]);

  const kdsMarkChangeBreakdown = useMemo(() => {
    if (kdsMarkChange <= 0) return kdsMarkChange === 0 ? [] : null;
    return findOptimalChange(kdsMarkChange, cashBills);
  }, [kdsMarkChange, cashBills]);

  const addKdsMarkCash = (amount: number) => {
    setKdsMarkCashReceived((prev) => prev + amount);
    setKdsMarkBillHistory((prev) => [...prev, amount]);
  };

  const undoLastKdsMarkBill = () => {
    if (kdsMarkBillHistory.length > 0) {
      const lastBill = kdsMarkBillHistory[kdsMarkBillHistory.length - 1];
      setKdsMarkCashReceived((prev) => prev - lastBill);
      setKdsMarkBillHistory((prev) => prev.slice(0, -1));
    }
  };

  const resetKdsMarkCash = () => {
    setKdsMarkCashReceived(0);
    setKdsMarkBillHistory([]);
  };

  const openKdsMarkPaidModal = (saleNumber: string) => {
    setKdsMarkingPaid(saleNumber);
    setKdsMarkPaymentMethod('cash');
    setKdsMarkCashReceived(0);
    setKdsMarkBillHistory([]);
  };

  const closeKdsMarkPaidModal = () => {
    setKdsMarkingPaid(null);
    setKdsMarkPaymentMethod('cash');
    setKdsMarkCashReceived(0);
    setKdsMarkBillHistory([]);
  };

  const canKdsMarkAsPaid = () => {
    if (!kdsMarkingPaid) return false;
    const sale = kdsUnpaidSales[kdsMarkingPaid];
    if (!sale) return false;
    if (kdsMarkPaymentMethod !== 'cash') return true;
    if (kdsMarkCashReceived < cashDuePesos(sale.total_amount)) return false;
    if (kdsMarkChange > 0 && !kdsMarkChangeBreakdown) return false;
    return true;
  };

  const handleKdsMarkAsPaid = async () => {
    if (!kdsMarkingPaid || !canKdsMarkAsPaid()) return;

    const sale = kdsUnpaidSales[kdsMarkingPaid];
    if (!sale) return;

    try {
      await settleUnpaidSale({
        saleId: sale.id,
        paymentMethod: kdsMarkPaymentMethod,
        cashReceived:
          kdsMarkPaymentMethod === 'cash' ? kdsMarkCashReceived : undefined,
        billHistory:
          kdsMarkPaymentMethod === 'cash' ? kdsMarkBillHistory : undefined,
        changeBreakdown:
          kdsMarkPaymentMethod === 'cash'
            ? kdsMarkChangeBreakdown || undefined
            : undefined,
      });
      await refreshCashDrawer();

      // Update local tracking
      setKdsUnpaidSales((prev) => {
        const newState = { ...prev };
        delete newState[kdsMarkingPaid];
        return newState;
      });

      closeKdsMarkPaidModal();
      toast.success('¡Pago registrado correctamente!');
    } catch (error) {
      console.error('Error marking sale as paid:', error);
      toast.error('Error al registrar el pago');
    }
  };

  // Load unpaid sales for KDS orders
  useEffect(() => {
    if (!(showKdsPanel && kdsOrders.length > 0)) return;
    let cancelled = false;
    const loadUnpaid = async () => {
      await db.init();
      const unpaidMap: Record<string, Sale> = {};
      for (const order of kdsOrders) {
        const sale = await db.getByIndex<Sale>(
          'sales',
          'sale_number',
          order.sale_number
        );
        if (sale?.payment_method === 'unpaid') {
          unpaidMap[order.sale_number] = sale;
        }
      }
      if (!cancelled) setKdsUnpaidSales(unpaidMap);
    };
    void loadUnpaid();
    return () => {
      cancelled = true;
    };
  }, [showKdsPanel, kdsOrders]);

  const canComplete = () => {
    if (cart.length === 0) return false;
    // Check for valid scheduled time if set
    if (scheduledTime && !isValidTime(scheduledTime)) return false;
    if (
      paymentMethod === 'online' ||
      paymentMethod === 'card' ||
      paymentMethod === 'on_delivery' ||
      paymentMethod === 'unpaid'
    )
      return true;
    if (paymentMethod === 'cash') {
      if (cashReceived < cashDue) return false;
      if (change > 0 && !changeBreakdown) return false;
      return true;
    }
    return false;
  };

  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveId(event.active.id as string);
  }, []);

  const saveProductOrder = useCallback(
    async (productsToSave?: Product[]) => {
      const list = productsToSave ?? sortedProducts;
      try {
        await db.init();
        await db.runReadWrite(['products'], async (tx) => {
          for (const [index, product] of list.entries()) {
            await new Promise<void>((resolve, reject) => {
              const request = tx.objectStore('products').put({
                ...product,
                display_order: index,
                updated_at: new Date().toISOString(),
              });
              request.onsuccess = () => resolve();
              request.onerror = () => reject(request.error);
            });
          }
        });
        await refreshProducts();
      } catch (error) {
        console.error('Error saving product order:', error);
      }
    },
    [sortedProducts, refreshProducts]
  );

  const handleDragEnd = useCallback(async (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);

    if (!over || active.id === over.id) {
      return;
    }

    const activeData = active.data.current;
    const overData = over.data.current;

    if (activeData?.type === 'category' && overData?.type === 'category') {
      const activeCategory = (active.id as string).replace('category-', '');
      const overCategory = (over.id as string).replace('category-', '');

      const oldIndex = categories.indexOf(activeCategory);
      const newIndex = categories.indexOf(overCategory);

      const newCategoryOrder = arrayMove(categories, oldIndex, newIndex);
      setCategoryOrder(newCategoryOrder);

      try {
        await patchAppSettings({ category_order: newCategoryOrder });
      } catch (error) {
        console.error('Error saving category order:', error);
      }
    } else if (activeData?.type === 'product' && overData?.type === 'product') {
      const oldIndex = sortedProducts.findIndex((p) => p.id === active.id);
      const newIndex = sortedProducts.findIndex((p) => p.id === over.id);

      const activeProduct = sortedProducts[oldIndex];
      const overProduct = sortedProducts[newIndex];

      // No cross-category drag
      if (activeProduct.category !== overProduct.category) {
        return;
      }

      const newProducts = arrayMove(sortedProducts, oldIndex, newIndex);
      setSortedProducts(newProducts);
      await saveProductOrder(newProducts);
    } else if (activeData?.type === 'combo' && overData?.type === 'combo') {
      const activeComboId = (active.id as string).replace('combo-', '');
      const overComboId = (over.id as string).replace('combo-', '');

      const oldIndex = sortedCombos.findIndex((c) => c.id === activeComboId);
      const newIndex = sortedCombos.findIndex((c) => c.id === overComboId);

      if (oldIndex !== -1 && newIndex !== -1) {
        const newSortedCombos = arrayMove(sortedCombos, oldIndex, newIndex);
        setSortedCombos(newSortedCombos);

        // Save combo order to database (batch update)
        try {
          const orderUpdates = newSortedCombos.map((combo, index) => ({
            id: combo.id,
            display_order: index,
          }));
          await updateCombosOrder(orderUpdates);
        } catch (error) {
          console.error('Error saving combo order:', error);
        }
      }
    }
  }, [
    categories,
    sortedProducts,
    sortedCombos,
    saveProductOrder,
    updateCombosOrder,
  ]);

  const activeProduct =
    activeId &&
    !activeId.toString().startsWith('category-') &&
    !activeId.toString().startsWith('combo-')
      ? sortedProducts.find((p) => p.id === activeId)
      : null;

  const activeCategory =
    activeId && activeId.toString().startsWith('category-')
      ? activeId.toString().replace('category-', '')
      : null;

  const activeCombo =
    activeId && activeId.toString().startsWith('combo-')
      ? sortedCombos.find(
          (c) => c.id === activeId.toString().replace('combo-', '')
        )
      : null;

  const loadNextSaleNumber = useCallback(async () => {
    try {
      await db.init();
      const settings = await db.get<AppSettings>('app_settings', 'default');
      if (settings?.next_sale_number && settings.next_sale_number > 0) {
        setNextSaleNumber(settings.next_sale_number);
        return;
      }
      const allSales = await db.getAll<Sale>('sales');
      const lastSaleNumber =
        allSales.length > 0
          ? Math.max(
              ...allSales.map((s) => {
                const numStr = s.sale_number.replace(/^S-/, '');
                return parseInt(numStr) || 0;
              })
            )
          : 0;
      setNextSaleNumber(lastSaleNumber + 1);
    } catch (error) {
      console.error('Error loading next sale number:', error);
    }
  }, []);

  catalogRefreshRef.current = {
    refreshProducts,
    refreshMateriaPrima,
    refreshMateriaPrimaCache,
    refreshCombos,
    refreshCashDrawer,
    loadSettings,
    loadNextSaleNumber,
  };

  const toggleLayoutLock = useCallback(async () => {
    try {
      await db.init();
      const newLockState = !isLayoutLocked;

      // If locking, save current product order
      if (newLockState) {
        await saveProductOrder();
      }

      await patchAppSettings({
        pos_layout_locked: newLockState,
        ...(categoryOrder.length > 0 ? { category_order: categoryOrder } : {}),
      });
      setIsLayoutLocked(newLockState);
    } catch (error) {
      console.error('Error toggling POS layout lock:', error);
      toast.error('Error al cambiar el estado del bloqueo');
    }
  }, [isLayoutLocked, categoryOrder, saveProductOrder]);

  useEffect(() => {
    loadStocks();
  }, [loadStocks]);

  useEffect(() => {
    loadSettings();
    loadNextSaleNumber();
    // we no longer use global events for lock/save
  }, [loadSettings, loadNextSaleNumber]);

  const posVisitReady = useRef(false);
  const refreshCatalogIfChanged = useCallback(() => {
    const currentEpoch = readCatalogEpoch();
    const currentStamp = readCatalogStamp();
    if (
      currentEpoch === catalogEpochSeen.current &&
      currentStamp === catalogStampSeen.current
    ) {
      return;
    }
    catalogEpochSeen.current = currentEpoch;
    catalogStampSeen.current = currentStamp;
    const refresh = catalogRefreshRef.current;
    void refresh.refreshProducts();
    void refresh.refreshMateriaPrima();
    void refresh.refreshMateriaPrimaCache();
    void refresh.refreshCombos();
    void refresh.refreshCashDrawer();
    void refresh.loadSettings();
    void refresh.loadNextSaleNumber();
  }, []);
  useEffect(() => {
    if (!visible) return;
    if (!posVisitReady.current) {
      posVisitReady.current = true;
      catalogEpochSeen.current = readCatalogEpoch();
      catalogStampSeen.current = readCatalogStamp();
      return;
    }
    refreshCatalogIfChanged();
    void loadSettings();
  }, [visible, refreshCatalogIfChanged, loadSettings]);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key && event.key !== CATALOG_STAMP_KEY) return;
      refreshCatalogIfChanged();
    };
    const onStamp = () => {
      if (checkoutBusyRef.current) return;
      refreshCatalogIfChanged();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !checkoutBusyRef.current) {
        refreshCatalogIfChanged();
      }
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(CATALOG_STAMP_KEY, onStamp);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(CATALOG_STAMP_KEY, onStamp);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshCatalogIfChanged]);

  useEffect(() => {
    const sorted = [...products].sort((a, b) => {
      const orderA = a.display_order ?? 999999;
      const orderB = b.display_order ?? 999999;
      return orderA - orderB;
    });
    setSortedProducts(sorted);
  }, [products]);

  useEffect(() => {
    if (selectedCategory !== null && selectedCategory !== 'combos' && selectedCategory !== 'hamburguesas') {
      setSelectedBurgerType(null);
    }
  }, [selectedCategory]);

  // Sync sorted combos with active combos (sorted by display_order)
  useEffect(() => {
    const active = combos.filter((c) => c.active);
    const sorted = [...active].sort((a, b) => {
      const orderA = a.display_order ?? 999999;
      const orderB = b.display_order ?? 999999;
      return orderA - orderB;
    });
    setSortedCombos(sorted);
  }, [combos]);

  // Load products with removable ingredients (using cache - sync)
  useEffect(() => {
    if (productMPCache.size === 0) return;

    const productsWithRemovable = new Set<string>();
    const removableByName: Record<string, string[]> = {};

    for (const product of products) {
      if (product.uses_materia_prima) {
        const productMPs = getProductMateriaPrimaCached(product.id);
        const removableIngredients: string[] = [];

        for (const mp of productMPs) {
          if (mp.removable) {
            const mpData = materiaPrima.find(
              (m) => m.id === mp.materia_prima_id
            );
            if (mpData) {
              removableIngredients.push(mpData.name);
            }
          }
        }

        if (removableIngredients.length > 0) {
          productsWithRemovable.add(product.id);
          removableByName[product.name] = removableIngredients;
        }
      }
    }

    setProductsWithRemovableIngredients(productsWithRemovable);
    setProductRemovableIngredients(removableByName);
  }, [products, materiaPrima, productMPCache, getProductMateriaPrimaCached]);

  // Calculate combo stock availability and numeric stock counts
  useEffect(() => {
    const calculateComboStock = async () => {
      const stockStatus: Record<string, boolean> = {};
      const stockCounts: Record<string, number> = {};

      for (const combo of activeCombos) {
        if (!productStocksReady) {
          stockStatus[combo.id] = false;
          stockCounts[combo.id] = 0;
          continue;
        }
        const defaults = combo.slots.flatMap((slot) =>
          Array.from({ length: slot.quantity }, () => ({
            productId: slot.default_product_id,
            quantity: 1,
            variableIngredients: defaultVariableIngredients(slot.default_product_id),
          }))
        );
        const units = countFulfillableCopies(
          defaults,
          cartStockLines(cart),
          posSnapshot
        );
        stockStatus[combo.id] = units > 0;
        stockCounts[combo.id] = units;
      }

      setComboStockStatus(stockStatus);
      setComboStockCounts(stockCounts);
    };

    calculateComboStock();
  }, [activeCombos, cart, cartStockLines, products, productStocks, productStocksReady, defaultVariableIngredients, posSnapshot]);

  // Keep the KDS order count current while the POS is open
  useEffect(() => {
    if (!visible) return;
    if (kdsMode === 'off') {
      kdsWatchingRef.current = false;
      setKdsOrders([]);
      return;
    }

    kdsWatchingRef.current = true;
    fetchKdsOrders();
    let cancelled = false;
    let stopQueue: (() => void) | undefined;
    let stopQueueNotice: (() => void) | undefined;
    const refreshUncertainSales = () => {
      void import('../lib/kdsQueue').then(async ({ listUncertainKdsSales }) => {
        if (cancelled) return;
        setKdsUncertainSales(await listUncertainKdsSales());
      });
    };
    void import('../lib/kdsQueue').then(async ({ recoverKdsAttempts, listUncertainKdsSales, startKdsQueueConsumer }) => {
      await recoverKdsAttempts();
      if (cancelled) return;
      setKdsUncertainSales(await listUncertainKdsSales());
      if (cancelled) return;
      stopQueue = startKdsQueueConsumer();
    });
    void import('../lib/kdsQueueNotice').then(({ subscribeKdsQueueChange }) => {
      if (cancelled) return;
      stopQueueNotice = subscribeKdsQueueChange(refreshUncertainSales);
    });
    const stopLocalNotice =
      kdsMode === 'local'
        ? subscribeLocalKdsChange(() => {
            void fetchKdsOrders();
          })
        : undefined;

    if (kdsMode === 'server') {
      connectKdsWebSocket();
      kdsPollingRef.current = setInterval(() => {
        if (kdsWsRef.current?.readyState === WebSocket.OPEN) return;
        void fetchKdsOrders();
      }, 10000);
    } else if (kdsMode === 'local') {
      kdsPollingRef.current = setInterval(fetchKdsOrders, 15000);
      void pruneCompletedLocalKdsOrders();
    }

    return () => {
      kdsWatchingRef.current = false;
      // Clean up polling
      if (kdsPollingRef.current) {
        clearInterval(kdsPollingRef.current);
        kdsPollingRef.current = null;
      }

      // Clean up WebSocket
      if (kdsWsRef.current) {
        kdsWsRef.current.close();
        kdsWsRef.current = null;
      }

      // Clean up reconnect timeout
      if (kdsWsReconnectRef.current) {
        clearTimeout(kdsWsReconnectRef.current);
        kdsWsReconnectRef.current = null;
      }
      cancelled = true;
      stopQueue?.();
      stopQueueNotice?.();
      stopLocalNotice?.();
    };
  }, [visible, kdsMode, fetchKdsOrders, connectKdsWebSocket]);

  useEffect(() => {
    setPosBusyState({
      cartOpen: cart.length > 0,
      checkoutBusy: processing,
    });
  }, [cart.length, processing]);

  useEffect(() => {
    return () => {
      setPosBusyState({ cartOpen: false, checkoutBusy: false });
    };
  }, []);

  // Focus address input when editing modal opens
  useEffect(() => {
    if (kdsEditingAddress && kdsAddressInputRef.current) {
      kdsAddressInputRef.current.focus();
    }
  }, [kdsEditingAddress]);

  const activeKdsCount = kdsOrders.filter(
    (order) => order.status === 'pending' || order.status === 'on_delivery'
  ).length;

  if (loading) return <ViewLoader />;

  const kdsRetryBanner = kdsSendFailed ? (
    <div
      className='mx-4 mt-4 p-3 rounded-lg flex items-center justify-between gap-3'
      style={{
        backgroundColor: 'var(--color-background-accent)',
        color: 'var(--color-text)',
      }}
    >
      <span>El pedido no llegó a cocina.</span>
      <button
        onClick={() => {
          void kdsRetryRef.current?.();
        }}
        className='px-3 py-2 rounded-lg font-semibold'
        style={{
          backgroundColor: 'var(--color-primary)',
          color: 'var(--color-on-primary)',
        }}
      >
        Reenviar
      </button>
    </div>
  ) : null;

  const posTree = (
    <>
      <div
        className='flex flex-col h-screen'
        style={{ backgroundColor: 'var(--color-background)' }}
      >
        {kdsRetryBanner}
        {kdsUncertainSales.length > 0 && (
          <div
            className='mx-4 mt-4 p-3 rounded-lg space-y-2'
            style={{
              backgroundColor: 'var(--color-background-accent)',
              color: 'var(--color-text)',
            }}
          >
            <p>Hay envíos a cocina inciertos. Conciliá cada venta antes de reenviar.</p>
            {kdsUncertainSales.map((sale) => (
              <div key={sale.id} className='flex items-center justify-between gap-2'>
                <span>Venta #{sale.sale_number}</span>
                <button
                  className='px-3 py-1 rounded'
                  style={{
                    backgroundColor: 'var(--color-primary)',
                    color: 'var(--color-on-primary)',
                  }}
                  onClick={() => {
                    const orderId = window.prompt(
                      'Si cocina ya tiene el pedido, ingresá el ID confirmado. Dejá vacío para marcar conciliado sin reenviar.'
                    );
                    void import('../lib/kdsQueue').then(async ({ reconcileKdsSale, listUncertainKdsSales }) => {
                      if (orderId && orderId.trim()) {
                        await reconcileKdsSale(sale.id, 'retry-put', orderId.trim());
                        await sendToKDS(sale);
                      } else if (orderId !== null) {
                        await reconcileKdsSale(sale.id, 'mark-reconciled');
                      }
                      setKdsUncertainSales(await listUncertainKdsSales());
                    });
                  }}
                >
                  Conciliar
                </button>
              </div>
            ))}
          </div>
        )}
        <div className='flex flex-1 min-h-0'>
        <div className='flex-1 overflow-auto scrollbar-hide relative'>
          {/* Sticky Filter Container */}
          <div
            className='sticky top-0 z-20'
            style={{ backgroundColor: 'var(--color-background)' }}
          >
            {/* Category Filter Bar */}
            <div className='px-6 pb-1 pt-3 flex items-center justify-between gap-4'>
              {/* Category Tabs */}
              <div className='flex gap-2 overflow-x-auto scrollbar-hide flex-1'>
                <button
                  onClick={() => setSelectedCategory(null)}
                  className='px-4 py-2 rounded-lg font-semibold text-sm whitespace-nowrap transition-all'
                  style={{
                    backgroundColor:
                      selectedCategory === null
                        ? 'var(--color-accent)'
                        : 'var(--color-background-secondary)',
                    color:
                      selectedCategory === null
                        ? 'var(--color-on-accent)'
                        : 'var(--color-text)',
                  }}
                >
                  Todos
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setSelectedCategory(cat)}
                    className='px-4 py-2 rounded-lg font-semibold text-sm whitespace-nowrap transition-all capitalize'
                    style={{
                      backgroundColor:
                        selectedCategory === cat
                          ? 'var(--color-accent)'
                          : 'var(--color-background-secondary)',
                      color:
                        selectedCategory === cat
                          ? 'var(--color-on-accent)'
                          : 'var(--color-text)',
                    }}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {/* Action Buttons */}
              <div className='flex items-center gap-2 shrink-0'>
                <button
                  type='button'
                  onClick={toggleLayoutLock}
                  className='p-2 transition-transform'
                  aria-label={
                    isLayoutLocked
                      ? 'Desbloquear diseño del POS'
                      : 'Bloquear diseño del POS'
                  }
                >
                  {isLayoutLocked ? (
                    <Lock size={20} style={{ color: 'var(--color-accent)' }} />
                  ) : (
                    <Unlock size={20} style={{ color: 'var(--color-accent)' }} />
                  )}
                </button>
                {kdsMode !== 'off' && (
                  <button
                    type='button'
                    onClick={() => setShowKdsPanel(true)}
                    className='relative p-2 transition-transform'
                    aria-label={
                      activeKdsCount > 0
                        ? `Ver pedidos KDS, ${activeKdsCount} pedidos`
                        : 'Ver pedidos KDS'
                    }
                  >
                    <Eye size={20} style={{ color: 'var(--color-accent)' }} />
                    {activeKdsCount > 0 && (
                      <span
                        className='absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full text-[10px] font-bold leading-4 text-center'
                        style={{
                          backgroundColor: 'var(--color-primary)',
                          color: 'var(--color-on-primary, #fff)',
                        }}
                      >
                        {activeKdsCount}
                      </span>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Burger Type Filter Row - only show when relevant categories are selected */}
            {(selectedCategory === null || selectedCategory === 'combos' || selectedCategory === 'hamburguesas') && (
              <div className='px-6 pt-1 pb-3 flex gap-2 overflow-x-auto scrollbar-hide'>
              <button
                onClick={() => setSelectedBurgerType(null)}
                className='px-4 py-2 rounded-lg font-semibold text-sm whitespace-nowrap transition-all'
                style={{
                  backgroundColor:
                    selectedBurgerType === null
                      ? 'var(--color-accent)'
                      : 'var(--color-background-secondary)',
                  color:
                    selectedBurgerType === null
                      ? 'var(--color-on-accent)'
                      : 'var(--color-text)',
                }}
              >
                Todos
              </button>
              <button
                onClick={() => setSelectedBurgerType('simple')}
                className='px-4 py-2 rounded-lg font-semibold text-sm whitespace-nowrap transition-all'
                style={{
                  backgroundColor:
                    selectedBurgerType === 'simple'
                      ? 'var(--color-accent)'
                      : 'var(--color-background-secondary)',
                  color:
                    selectedBurgerType === 'simple'
                      ? 'var(--color-on-accent)'
                      : 'var(--color-text)',
                }}
              >
                Simple
              </button>
              <button
                onClick={() => setSelectedBurgerType('double')}
                className='px-4 py-2 rounded-lg font-semibold text-sm whitespace-nowrap transition-all'
                style={{
                  backgroundColor:
                    selectedBurgerType === 'double'
                      ? 'var(--color-accent)'
                      : 'var(--color-background-secondary)',
                  color:
                    selectedBurgerType === 'double'
                      ? 'var(--color-on-accent)'
                      : 'var(--color-text)',
                }}
              >
                Doble
              </button>
              <button
                onClick={() => setSelectedBurgerType('triple')}
                className='px-4 py-2 rounded-lg font-semibold text-sm whitespace-nowrap transition-all'
                style={{
                  backgroundColor:
                    selectedBurgerType === 'triple'
                      ? 'var(--color-accent)'
                      : 'var(--color-background-secondary)',
                  color:
                    selectedBurgerType === 'triple'
                      ? 'var(--color-on-accent)'
                      : 'var(--color-text)',
                }}
              >
                Triple
              </button>
              </div>
            )}
          </div>

          <PosCatalogDnd
            sensors={sensors}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            activeProduct={activeProduct ?? null}
            activeCombo={activeCombo ?? null}
            activeCategory={activeCategory}
            categories={categories}
            selectedCategory={selectedCategory}
            selectedBurgerType={selectedBurgerType}
            sortedCombos={sortedCombos}
            productsById={productsById}
            productsByCategory={productsByCategory}
            isLayoutLocked={isLayoutLocked}
            showPayment={showPayment}
            onAddToCart={handleProductCardAction}
            onOpenComboModal={openComboModal}
            getProductStock={getProductStock}
            getDisplayPrice={getDisplayPrice}
            productsWithRemovableIngredients={productsWithRemovableIngredients}
            productStocksReady={productStocksReady}
            comboStockStatus={comboStockStatus}
            comboStockCounts={comboStockCounts}
            comboDisplayPrices={comboDisplayPrices}
          />
        </div>

        <div
          className={`shadow-xl p-6 flex flex-col transition-all duration-300 ${
            showPayment ? 'w-full max-w-[600px] sm:w-[min(600px,46%)]' : 'w-96'
          }`}
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <div className='flex items-center justify-between mb-6'>
            <div
              className='text-sm font-semibold'
              style={{ color: 'var(--color-text)' }}
            >
              {editingOrderId ? (
                <span
                  className='flex items-center gap-2'
                  style={{ color: 'var(--color-accent)' }}
                >
                  <Pencil size={14} />
                  Editando Pedido
                </span>
              ) : (
                <>
                  Venta #
                  {nextSaleNumber !== null
                    ? nextSaleNumber.toLocaleString('es-AR')
                    : '...'}
                </>
              )}
            </div>
            <div className='flex items-center gap-2'>
              {editingOrderId && (
                <button
                  onClick={cancelEdit}
                  className='text-xs px-2 py-1 rounded hover:opacity-80'
                  style={{
                    backgroundColor: 'var(--color-background-accent)',
                    color: 'var(--color-text)',
                  }}
                >
                  Cancelar
                </button>
              )}
              {cart.length > 0 && (
                <button
                  onClick={() => {
                    if (editingOrderId) {
                      cancelEdit();
                    } else {
                      setCart([]);
                      setShowPayment(false);
                      setCashReceived(0);
                      setBillHistory([]);
                      setPaymentMethod('cash');
                      setScheduledTime('');
                      resetCustomerName();
                      setOrderType('pickup');
                      setDeliveryAddress('');
                    }
                  }}
                  className='text-red-500 hover:text-red-700'
                >
                  <Trash2 size={20} />
                </button>
              )}
            </div>
          </div>

          {/* Two-column layout when in payment mode */}
          <div
            className={`flex-1 flex ${
              showPayment ? 'gap-6' : 'flex-col'
            } overflow-hidden`}
          >
            {/* Cart Column */}
            <div
              className={`${
                showPayment ? 'w-2/4 border-r pr-4' : 'flex-1'
              } overflow-auto scrollbar-hide ${showPayment ? '' : 'mb-6'}`}
              style={{
                borderColor: showPayment
                  ? 'var(--color-background-accent)'
                  : 'transparent',
              }}
            >
              {cart.length === 0 ? (
                <div
                  className='text-center opacity-60 mt-12'
                  style={{ color: 'var(--color-text)' }}
                >
                  El carrito está vacío
                </div>
              ) : (
                <div className='space-y-3'>
                  {showPayment && (
                    <div
                      className='text-sm font-semibold mb-3 pb-2 border-b'
                      style={{
                        color: 'var(--color-text)',
                        borderColor: 'var(--color-background-accent)',
                      }}
                    >
                      Resumen del Pedido (
                      {cart.reduce((sum, item) => sum + item.quantity, 0)}{' '}
                      items)
                    </div>
                  )}
                  {cart.map((item) => (
                    <div
                      key={item.cartItemId}
                      className='p-3 rounded-lg'
                      style={{ backgroundColor: 'var(--color-background)' }}
                    >
                      <div className='flex items-center justify-between mb-1'>
                        <div className='flex items-center gap-2'>
                          <div
                            className={`font-semibold ${
                              showPayment ? 'text-sm' : ''
                            }`}
                            style={{ color: 'var(--color-text)' }}
                          >
                            {item.name}
                          </div>
                          {item.isCombo && (
                            <span
                              className='text-xs px-1.5 py-0.5 rounded'
                              style={{
                                backgroundColor: 'var(--color-accent)',
                                color: 'var(--color-on-accent)',
                              }}
                            >
                              COMBO
                            </span>
                          )}
                        </div>
                        {!showPayment && (
                          <button
                            onClick={() => removeFromCart(item.cartItemId)}
                            className='text-red-500'
                          >
                            <X size={18} />
                          </button>
                        )}
                      </div>
                      {/* Combo selections display */}
                      {item.isCombo && item.comboSelections && (
                        <div
                          className='text-xs mb-2 pl-2 border-l-2'
                          style={{
                            borderColor: 'var(--color-accent)',
                            color: 'var(--color-text)',
                            opacity: 0.8,
                          }}
                        >
                          {item.comboSelections.map((sel, idx) => (
                            <div key={idx} className='mb-0.5'>
                              <span className='font-medium'>
                                {sel.slotName}:
                              </span>{' '}
                              {sel.productName}
                              {sel.removedIngredients.length > 0 && (
                                <span
                                  className='italic ml-1'
                                  style={{ color: 'var(--color-primary)' }}
                                >
                                  (sin {sel.removedIngredients.join(', ')})
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                      {/* Regular product removed ingredients */}
                      {!item.isCombo && item.removedIngredients.length > 0 && (
                        <div
                          className='text-xs mb-2 italic'
                          style={{ color: 'var(--color-primary)' }}
                        >
                          Sin: {item.removedIngredients.join(', ')}
                        </div>
                      )}
                      <div className='flex items-center justify-between'>
                        {showPayment ? (
                          <span
                            className='text-sm opacity-70'
                            style={{ color: 'var(--color-text)' }}
                          >
                            x{formatNumber(item.quantity)}
                          </span>
                        ) : (
                          <div className='flex items-center gap-2'>
                            <button
                              onClick={() =>
                                updateQuantity(
                                  item.cartItemId,
                                  item.quantity - 1
                                )
                              }
                              className='w-8 h-8 rounded'
                              style={{
                                backgroundColor:
                                  'var(--color-background-secondary)',
                                color: 'var(--color-text)',
                              }}
                            >
                              -
                            </button>
                            <span
                              className='w-8 text-center'
                              style={{ color: 'var(--color-text)' }}
                            >
                              {formatNumber(item.quantity)}
                            </span>
                            <button
                              onClick={() =>
                                updateQuantity(
                                  item.cartItemId,
                                  item.quantity + 1
                                )
                              }
                              className='w-8 h-8 rounded'
                              style={{
                                backgroundColor:
                                  'var(--color-background-secondary)',
                                color: 'var(--color-text)',
                              }}
                            >
                              +
                            </button>
                          </div>
                        )}
                        <div
                          className='font-bold'
                          style={{ color: 'var(--color-text)' }}
                        >
                          {formatPrice(item.price * item.quantity)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Payment Column - only visible when showPayment is true */}
            {showPayment && (
              <div className='w-3/4 overflow-auto scrollbar-hide flex flex-col'>
                {/* Subtotal and delivery charge breakdown */}
                {currentDeliveryCharge > 0 && (
                  <div
                    className='mb-2 text-sm'
                    style={{ color: 'var(--color-text)' }}
                  >
                    <div className='flex justify-between'>
                      <span>Subtotal:</span>
                      <span>{formatPrice(subtotal)}</span>
                    </div>
                    <div className='flex justify-between'>
                      <span>Cargo por Delivery:</span>
                      <span>{formatPrice(currentDeliveryCharge)}</span>
                    </div>
                  </div>
                )}
                {orderType === 'delivery' &&
                  isDeliveryFree &&
                  deliveryChargeAmount > 0 && (
                    <div
                      className='mb-2 text-sm flex justify-between'
                      style={{ color: 'var(--color-accent)' }}
                    >
                      <span>Delivery Gratis</span>
                      <span className='line-through opacity-60'>
                        {formatPrice(deliveryChargeAmount)}
                      </span>
                    </div>
                  )}
                <div
                  className='flex justify-between text-xl font-bold mb-4 pb-3 border-b'
                  style={{
                    color: 'var(--color-text)',
                    borderColor: 'var(--color-background-accent)',
                  }}
                >
                  <span>Total:</span>
                  <span style={{ color: 'var(--color-primary)' }}>
                    {formatPrice(total)}
                  </span>
                </div>
                {paymentMethod === 'cash' && cashDue !== total && (
                  <div
                    className='flex justify-between text-sm mb-3'
                    style={{ color: 'var(--color-text)' }}
                  >
                    <span>A cobrar en efectivo:</span>
                    <span className='font-bold'>{formatPrice(cashDue)}</span>
                  </div>
                )}
                {/* Payment methods inside payment column */}
                <div className='mb-4'>
                  <div
                    className='text-sm mb-2'
                    style={{ color: 'var(--color-text)' }}
                  >
                    Método de Pago:
                  </div>
                  <div className='grid grid-cols-2 gap-2 mb-4'>
                    <button
                      onClick={() => {
                        setPaymentMethod('cash');
                        setCashReceived(0);
                        setBillHistory([]);
                      }}
                      className='py-2 px-3 rounded-lg font-semibold flex items-center justify-center gap-2 transition-all text-sm'
                      style={
                        paymentMethod === 'cash'
                          ? {
                              backgroundColor: 'var(--color-primary)',
                              color: 'var(--color-on-primary)',
                            }
                          : {
                              backgroundColor: 'var(--color-background-accent)',
                              color: 'var(--color-text)',
                            }
                      }
                    >
                      <Banknote size={16} />
                      Efectivo
                    </button>
                    <button
                      onClick={() => setPaymentMethod('online')}
                      className='py-2 px-3 rounded-lg font-semibold flex items-center justify-center gap-2 transition-all text-sm'
                      style={
                        paymentMethod === 'online'
                          ? {
                              backgroundColor: 'var(--color-primary)',
                              color: 'var(--color-on-primary)',
                            }
                          : {
                              backgroundColor: 'var(--color-background-accent)',
                              color: 'var(--color-text)',
                            }
                      }
                    >
                      <Smartphone size={16} />
                      Transferencia
                    </button>
                    <button
                      onClick={() => setPaymentMethod('card')}
                      className='py-2 px-3 rounded-lg font-semibold flex items-center justify-center gap-2 transition-all text-sm'
                      style={
                        paymentMethod === 'card'
                          ? {
                              backgroundColor: 'var(--color-primary)',
                              color: 'var(--color-on-primary)',
                            }
                          : {
                              backgroundColor: 'var(--color-background-accent)',
                              color: 'var(--color-text)',
                            }
                      }
                    >
                      <CreditCard size={16} />
                      Tarjeta
                    </button>
                    <button
                      onClick={() => setPaymentMethod('on_delivery')}
                      className='py-2 px-3 rounded-lg font-semibold flex items-center justify-center gap-2 transition-all text-sm'
                      style={
                        paymentMethod === 'on_delivery'
                          ? {
                              backgroundColor: 'var(--color-primary)',
                              color: 'var(--color-on-primary)',
                            }
                          : {
                              backgroundColor: 'var(--color-background-accent)',
                              color: 'var(--color-text)',
                            }
                      }
                    >
                      <Truck size={16} />
                      En Entrega
                    </button>
                  </div>
                </div>

                {/* Cash Calculator - Only for cash payment */}
                {paymentMethod === 'cash' && (
                  <div className='mb-4'>
                    <div className='flex items-center justify-between mb-2'>
                      <div
                        className='text-sm'
                        style={{ color: 'var(--color-text)' }}
                      >
                        Efectivo Recibido:
                      </div>
                      <div className='flex gap-2'>
                        {billHistory.length > 0 && (
                          <button
                            onClick={undoLastBill}
                            className='text-xs px-2 py-1 rounded border flex items-center gap-1'
                            style={{
                              backgroundColor:
                                'var(--color-background-secondary)',
                              borderColor: 'var(--color-accent)',
                              color: 'var(--color-accent)',
                            }}
                          >
                            <Undo size={12} />
                          </button>
                        )}
                        {cashReceived > 0 && (
                          <button
                            onClick={resetCash}
                            className='text-xs px-2 py-1 rounded flex items-center gap-1'
                            style={{
                              backgroundColor: 'var(--color-background-accent)',
                              color: 'var(--color-text)',
                            }}
                          >
                            <RotateCcw size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                    <div
                      className='text-2xl font-bold mb-2'
                      style={{ color: 'var(--color-accent)' }}
                    >
                      {formatPrice(cashReceived)}
                    </div>
                    <div
                      className='text-sm mb-2'
                      style={{ color: 'var(--color-text)' }}
                    >
                      Cambio:{' '}
                      <span className='font-bold'>
                        {change >= 0 ? formatPrice(change) : '$0'}
                      </span>
                    </div>

                    {changeBreakdown && change > 0 && (
                      <div
                        className='mt-2 p-2 rounded-lg border'
                        style={{
                          backgroundColor: 'var(--color-background-accent)',
                          borderColor: 'var(--color-accent)',
                        }}
                      >
                        <div
                          className='text-xs font-semibold mb-1'
                          style={{ color: 'var(--color-accent)' }}
                        >
                          Entregar cambio:
                        </div>
                        <div className='flex flex-wrap gap-1'>
                          {changeBreakdown.map((item) => (
                            <span
                              key={item.bill_value}
                              className='text-xs px-2 py-1 rounded'
                              style={{
                                backgroundColor: 'var(--color-background)',
                                color: 'var(--color-text)',
                              }}
                            >
                              {formatNumber(item.quantity)}x{' '}
                              {formatPrice(item.bill_value)}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {change > 0 &&
                      !changeBreakdown &&
                      cashReceived >= total && (
                        <div
                          className='mt-2 p-2 rounded-lg border'
                          style={{
                            backgroundColor: 'var(--color-background-accent)',
                            borderColor: 'var(--color-primary)',
                          }}
                        >
                          <div
                            className='text-xs'
                            style={{ color: 'var(--color-primary)' }}
                          >
                            No se puede dar cambio exacto
                          </div>
                        </div>
                      )}

                    <div className='mt-3'>
                      <div className='grid grid-cols-5 gap-1'>
                        {BILLS.map((bill) => (
                          <button
                            key={bill}
                            onClick={() => addCash(bill)}
                            className='py-1.5 px-1 rounded text-xs font-semibold'
                            style={{
                              backgroundColor: 'var(--color-background-accent)',
                              color: 'var(--color-text)',
                            }}
                          >
                            +{formatPrice(bill)}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Non-cash payment indicator */}
                {paymentMethod !== 'cash' && (
                  <div
                    className='mb-4 p-3 rounded-lg border'
                    style={{
                      backgroundColor: 'var(--color-background-accent)',
                      borderColor: 'var(--color-accent)',
                    }}
                  >
                    <div
                      className='text-center'
                      style={{ color: 'var(--color-accent)' }}
                    >
                      <CreditCard size={24} className='mx-auto mb-1' />
                      <div className='text-sm font-semibold'>
                        {paymentMethod === 'online'
                          ? 'Transferencia'
                          : paymentMethod === 'card'
                          ? 'Tarjeta'
                          : 'Contra Entrega'}
                      </div>
                    </div>
                  </div>
                )}

                {/* Action buttons */}
                <div className='space-y-2 mt-auto'>
                  <button
                    onClick={completeSale}
                    disabled={!canComplete() || processing}
                    className='w-full py-3 rounded-lg font-bold disabled:opacity-50 disabled:cursor-not-allowed'
                    style={{
                      backgroundColor: 'var(--color-primary)',
                      color: 'var(--color-on-primary)',
                    }}
                  >
                    {processing ? 'Procesando...' : 'Completar Venta'}
                  </button>
                  <button
                    onClick={sendUnpaid}
                    disabled={
                      cart.length === 0 ||
                      processing ||
                      (scheduledTime !== '' && !isValidTime(scheduledTime))
                    }
                    className='w-full py-3 rounded-lg font-bold disabled:opacity-50 disabled:cursor-not-allowed'
                    style={{
                      backgroundColor: 'var(--color-accent)',
                      color: 'var(--color-on-accent)',
                    }}
                  >
                    {processing ? 'Procesando...' : 'Enviar Sin Pago'}
                  </button>
                  <button
                    onClick={cancelPayment}
                    className='w-full py-2 rounded-lg font-semibold'
                    style={{
                      backgroundColor: 'var(--color-background-accent)',
                      color: 'var(--color-text)',
                    }}
                  >
                    Volver
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Footer section - only when NOT in payment mode */}
          {!showPayment && (
            <div className='border-t pt-4'>
              {/* Pre-checkout: Time, Name, Order Type */}
              <div className='mb-4'>
                <label
                  className='flex items-center gap-2 text-sm mb-2'
                  style={{ color: 'var(--color-text)' }}
                >
                  <Clock size={16} />
                  <span>Hora programada (opcional)</span>
                </label>
                <input
                  type='text'
                  inputMode='numeric'
                  placeholder='HH:MM (ej: 20:30)'
                  value={scheduledTime}
                  onChange={(e) => handleTimeChange(e.target.value)}
                  className='w-full px-3 py-2 rounded-lg border focus:outline-none focus:ring-2'
                  style={{
                    backgroundColor: 'var(--color-background)',
                    borderColor:
                      scheduledTime && !isValidTime(scheduledTime)
                        ? '#ef4444'
                        : 'var(--color-background-accent)',
                    color: 'var(--color-text)',
                  }}
                />
                <div className='flex items-center justify-between mt-1'>
                  {scheduledTime && !isValidTime(scheduledTime) && (
                    <span className='text-xs' style={{ color: '#ef4444' }}>
                      Hora inválida
                    </span>
                  )}
                  {scheduledTime && isValidTime(scheduledTime) && (
                    <button
                      onClick={() => setScheduledTime('')}
                      className='text-xs hover:underline'
                      style={{ color: 'var(--color-accent)' }}
                    >
                      Limpiar hora
                    </button>
                  )}
                </div>
              </div>

              <PosCustomerNameField
                resetToken={customerNameReset}
                onDraftChange={onCustomerNameDraft}
              />

              {/* Order Type (Pickup / Delivery) */}
              <div className='mb-4'>
                <label
                  className='flex items-center gap-2 text-sm mb-2'
                  style={{ color: 'var(--color-text)' }}
                >
                  <span>Tipo de entrega</span>
                </label>
                <div className='flex gap-2'>
                  <button
                    onClick={() => setOrderType('pickup')}
                    className='flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-lg font-semibold transition-all'
                    style={{
                      backgroundColor:
                        orderType === 'pickup'
                          ? 'var(--color-accent)'
                          : 'var(--color-background)',
                      color:
                        orderType === 'pickup'
                          ? 'var(--color-on-accent)'
                          : 'var(--color-text)',
                    }}
                  >
                    <Home size={16} />
                    Retiro
                  </button>
                  <button
                    onClick={() => setOrderType('delivery')}
                    className='flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-lg font-semibold transition-all'
                    style={{
                      backgroundColor:
                        orderType === 'delivery'
                          ? 'var(--color-accent)'
                          : 'var(--color-background)',
                      color:
                        orderType === 'delivery'
                          ? 'var(--color-on-accent)'
                          : 'var(--color-text)',
                    }}
                  >
                    <Truck size={16} />
                    Delivery
                  </button>
                </div>
              </div>

              {/* Delivery Address - only show when delivery is selected */}
              {orderType === 'delivery' && (
                <div className='mb-4'>
                  <label
                    className='flex items-center gap-2 text-sm mb-2'
                    style={{ color: 'var(--color-text)' }}
                  >
                    <Truck size={16} />
                    <span>Dirección de entrega</span>
                  </label>
                  <input
                    type='text'
                    value={deliveryAddress}
                    onChange={(e) => setDeliveryAddress(e.target.value)}
                    placeholder='Ej: Calle 4 e/ 5 y 7 n276'
                    className='w-full px-3 py-2 rounded-lg border focus:outline-none focus:ring-2'
                    style={{
                      backgroundColor: 'var(--color-background)',
                      borderColor: 'var(--color-background-accent)',
                      color: 'var(--color-text)',
                    }}
                  />
                </div>
              )}

              {/* Total with delivery charge breakdown */}
              {currentDeliveryCharge > 0 && (
                <div
                  className='mb-2 text-sm'
                  style={{ color: 'var(--color-text)' }}
                >
                  <div className='flex justify-between'>
                    <span>Subtotal:</span>
                    <span>{formatPrice(subtotal)}</span>
                  </div>
                  <div className='flex justify-between'>
                    <span>Cargo por Delivery:</span>
                    <span>{formatPrice(currentDeliveryCharge)}</span>
                  </div>
                </div>
              )}
              {orderType === 'delivery' &&
                isDeliveryFree &&
                deliveryChargeAmount > 0 && (
                  <div
                    className='mb-2 text-sm flex justify-between'
                    style={{ color: 'var(--color-accent)' }}
                  >
                    <span>Delivery Gratis</span>
                    <span className='line-through opacity-60'>
                      {formatPrice(deliveryChargeAmount)}
                    </span>
                  </div>
                )}
              <div
                className='flex justify-between text-2xl font-bold mb-4'
                style={{ color: 'var(--color-text)' }}
              >
                <span>Total:</span>
                <span style={{ color: 'var(--color-primary)' }}>
                  {formatPrice(total)}
                </span>
              </div>

              {/* Proceed to payment button */}
              <button
                onClick={() => setShowPayment(true)}
                disabled={cart.length === 0}
                className='w-full py-4 rounded-lg text-white font-bold text-lg disabled:opacity-50 disabled:cursor-not-allowed transition-all hover:opacity-90'
                style={{
                  backgroundColor: 'var(--color-accent)',
                  color: 'var(--color-on-accent)',
                }}
              >
                Proceder al Pago
              </button>
            </div>
          )}
        </div>
        </div>
      </div>

      {/* KDS Orders Panel */}
      {showKdsPanel && (
        <div className='fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4'>
          <div
            className='w-full max-w-4xl max-h-[90vh] rounded-xl shadow-2xl overflow-hidden flex flex-col'
            style={{ backgroundColor: 'var(--color-background-secondary)' }}
          >
            <div
              className='px-6 py-4 flex items-center justify-between border-b'
              style={{ borderColor: 'var(--color-background-accent)' }}
            >
              <div className='flex items-center gap-3'>
                <ChefHat size={24} style={{ color: 'var(--color-primary)' }} />
                <h2
                  className='text-xl font-bold'
                  style={{ color: 'var(--color-text)' }}
                >
                  Pedidos en Cocina (KDS)
                </h2>
                {/* Connection Status Indicator */}
                {kdsMode === 'local' ? (
                  <span
                    className='text-xs px-2 py-1 rounded-full font-medium'
                    style={{ backgroundColor: '#8b5cf6', color: 'white' }}
                  >
                    Local
                  </span>
                ) : (
                  <span
                    className='text-xs px-2 py-1 rounded-full font-medium'
                    style={{
                      backgroundColor:
                        kdsConnectionStatus === 'connected'
                          ? '#10b981'
                          : kdsConnectionStatus === 'connecting'
                          ? '#f59e0b'
                          : kdsConnectionStatus === 'error'
                          ? '#ef4444'
                          : '#6b7280',
                      color: 'white',
                    }}
                  >
                    {kdsConnectionStatus === 'connected'
                      ? 'Conectado'
                      : kdsConnectionStatus === 'connecting'
                      ? 'Conectando...'
                      : kdsConnectionStatus === 'error'
                      ? 'Error'
                      : 'Desconectado'}
                  </span>
                )}
              </div>
              <button
                onClick={() => setShowKdsPanel(false)}
                className='flex justify-center items-center p-1 rounded-lg hover:opacity-80 transition-opacity'
                style={{ backgroundColor: 'var(--color-background-accent)' }}
              >
                <X size={20} style={{ color: 'var(--color-text)' }} />
              </button>
            </div>

            <div className='flex-1 overflow-auto p-6'>
              {kdsOrders.length === 0 ? (
                <div
                  className='text-center py-12 opacity-60'
                  style={{ color: 'var(--color-text)' }}
                >
                  <ChefHat size={48} className='mx-auto mb-4 opacity-40' />
                  <p>No hay pedidos en cocina</p>
                </div>
              ) : (
                <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4'>
                  {kdsOrders.map((order) => (
                    <div
                      key={order.id}
                      className={`rounded-lg p-4 border-2 transition-all duration-300 ${
                        order.status === 'completed'
                          ? 'opacity-50 scale-95'
                          : ''
                      }`}
                      style={{
                        backgroundColor: 'var(--color-background)',
                        borderColor:
                          order.scheduled_time &&
                          new Date(order.scheduled_time).getTime() < Date.now()
                            ? '#ef4444' // Red for overdue
                            : order.status === 'pending'
                            ? 'var(--color-accent)'
                            : 'var(--color-primary)',
                      }}
                    >
                      <div className='flex items-start justify-between mb-3'>
                        <div className='flex flex-col'>
                          <span
                            className='font-bold text-lg'
                            style={{ color: 'var(--color-text)' }}
                          >
                            #{order.sale_number}
                          </span>
                          {order.customer_name && (
                            <div
                              className='flex items-center gap-1 text-xs mt-0.5'
                              style={{ color: 'var(--color-text)' }}
                            >
                              <User size={12} />
                              {order.customer_name}
                            </div>
                          )}
                          {order.order_type && (
                            <span
                              className='inline-block px-2 py-0.5 rounded text-xs font-semibold mt-1'
                              style={{
                                backgroundColor:
                                  order.order_type === 'delivery'
                                    ? '#3b82f6'
                                    : '#10b981',
                                color: 'white',
                              }}
                            >
                              {order.order_type === 'delivery' ? (
                                <>
                                  <Truck size={10} className='inline mr-1' />
                                  Delivery
                                </>
                              ) : (
                                <>
                                  <Home size={10} className='inline mr-1' />
                                  Retiro
                                </>
                              )}
                            </span>
                          )}
                          {order.order_type === 'delivery' && (
                            <div
                              className='mt-1 text-xs italic flex items-center gap-1 cursor-pointer hover:opacity-80'
                              style={{
                                color: 'var(--color-text)',
                                opacity: 0.8,
                              }}
                              onClick={() => {
                                setKdsEditingAddress(order.id);
                                setKdsAddressValue(
                                  order.delivery_address || ''
                                );
                              }}
                            >
                              📍 {order.delivery_address || 'Sin dirección'}
                              <Pencil size={10} />
                            </div>
                          )}
                          {order.scheduled_time && (
                            <div
                              className='flex items-center gap-1 text-xs mt-1 font-medium'
                              style={{
                                color:
                                  new Date(order.scheduled_time).getTime() <
                                  Date.now()
                                    ? '#ef4444'
                                    : 'var(--color-accent)',
                              }}
                            >
                              <Clock size={12} />
                              {new Date(
                                order.scheduled_time
                              ).toLocaleTimeString('es-AR', {
                                hour: '2-digit',
                                minute: '2-digit',
                                hour12: false,
                              })}
                              {new Date(order.scheduled_time).getTime() <
                                Date.now() && (
                                <span className='ml-1'>(ATRASADO)</span>
                              )}
                            </div>
                          )}
                        </div>
                        <span
                          className='px-2 py-1 rounded-full text-xs font-semibold flex items-center gap-1'
                          style={{
                            backgroundColor:
                              order.status === 'pending'
                                ? 'var(--color-accent)'
                                : order.status === 'on_delivery'
                                ? '#3b82f6'
                                : 'var(--color-primary)',
                            color:
                              order.status === 'pending'
                                ? 'var(--color-on-accent)'
                                : 'white',
                          }}
                        >
                          {order.status === 'pending' ? (
                            <>
                              <ChefHat size={12} />
                              Pendiente
                            </>
                          ) : order.status === 'on_delivery' ? (
                            <>
                              <Truck size={12} />
                              En Camino
                            </>
                          ) : (
                            <>
                              <CheckCircle size={12} />
                              Entregado
                            </>
                          )}
                        </span>
                      </div>

                      <div className='space-y-2 mb-4'>
                        {(() => {
                          // Helper to create a signature for an item
                          const getItemSignature = (item: KDSOrderItem) => {
                            const removed = (item.removed_ingredients || [])
                              .slice()
                              .sort()
                              .join(',');
                            return `${item.product_name}|${removed}`;
                          };

                          const isPapasFritas = (item: KDSOrderItem) =>
                            item.category?.toLowerCase() === 'papas fritas';

                          // Helper to get signature for a combo instance
                          const getComboInstanceSignature = (
                            items: KDSOrderItem[]
                          ) => {
                            return items.map(getItemSignature).join('::');
                          };

                          // Group items by combo_name
                          const comboGroups: Record<string, KDSOrderItem[]> =
                            {};
                          const standaloneItems: {
                            item: KDSOrderItem;
                            originalIndex: number;
                          }[] = [];

                          order.items.forEach((item, idx) => {
                            if (item.combo_name) {
                              if (!comboGroups[item.combo_name]) {
                                comboGroups[item.combo_name] = [];
                              }
                              comboGroups[item.combo_name].push(item);
                            } else {
                              standaloneItems.push({
                                item,
                                originalIndex: idx,
                              });
                            }
                          });

                          // Process combo groups into unique instances with quantities
                          type ProcessedCombo = {
                            comboName: string;
                            items: {
                              item: KDSOrderItem;
                              originalIndex: number;
                            }[];
                            quantity: number;
                          };
                          const processedCombos: ProcessedCombo[] = [];

                          Object.entries(comboGroups).forEach(
                            ([comboName]) => {
                              const instances = kdsComboInstances(
                                order.items,
                                comboName
                              );

                              // Group identical instances
                              const instanceMap = new Map<
                                string,
                                {
                                  items: {
                                    item: KDSOrderItem;
                                    originalIndex: number;
                                  }[];
                                  count: number;
                                }
                              >();

                              instances.forEach((instance) => {
                                const signature = getComboInstanceSignature(
                                  instance.map((i) => i.item)
                                );
                                const existing = instanceMap.get(signature);
                                if (existing) {
                                  existing.count++;
                                } else {
                                  instanceMap.set(signature, {
                                    items: instance,
                                    count: 1,
                                  });
                                }
                              });

                              // Convert to processed combos
                              instanceMap.forEach(({ items, count }) => {
                                processedCombos.push({
                                  comboName,
                                  items,
                                  quantity: count,
                                });
                              });
                            }
                          );

                          const elements: React.ReactNode[] = [];

                          // Render combo groups
                          processedCombos.forEach((combo, comboIdx) => {
                            // Combo header
                            elements.push(
                              <div
                                key={`combo-header-${comboIdx}`}
                                className='text-xs font-bold px-2 py-1 rounded'
                                style={{
                                  backgroundColor: 'var(--color-accent)',
                                  color: 'var(--color-on-accent)',
                                  marginTop: comboIdx > 0 ? '0.5rem' : '0',
                                }}
                              >
                                {combo.quantity > 1
                                  ? `${combo.quantity}x COMBO`
                                  : 'COMBO'}{' '}
                                {combo.comboName}
                              </div>
                            );

                            // Combo products
                            combo.items.forEach(
                              ({ item, originalIndex }, itemIdx) => {
                                const removableIngredients =
                                  getRemovableIngredientsForProduct(
                                    item.product_name
                                  );
                                const isEditingThis =
                                  kdsEditingIngredients?.orderId === order.id &&
                                  kdsEditingIngredients?.itemIndex ===
                                    originalIndex;

                                elements.push(
                                  <div
                                    key={`combo-${comboIdx}-item-${itemIdx}`}
                                    className='text-sm rounded-lg p-2'
                                    style={{
                                      color: isPapasFritas(item) ? '#1c1917' : 'var(--color-text)',
                                      fontWeight: isPapasFritas(item) ? 800 : undefined,
                                      background: isPapasFritas(item)
                                        ? 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)'
                                        : isEditingThis
                                        ? 'var(--color-background-accent)'
                                        : 'transparent',
                                      borderLeft: isPapasFritas(item) ? '3px solid #b45309' : undefined,
                                      marginLeft: '0.75rem',
                                    }}
                                  >
                                    <div className='flex justify-between items-center'>
                                      <span>
                                        {combo.quantity > 1
                                          ? `${combo.quantity}x`
                                          : `${item.quantity}x`}{' '}
                                        {item.product_name}
                                      </span>
                                      <div className='flex items-center gap-2'>
                                        <span className='opacity-60'>
                                          {formatPrice(
                                            item.product_price *
                                              item.quantity *
                                              combo.quantity
                                          )}
                                        </span>
                                        {removableIngredients.length > 0 && (
                                          <button
                                            onClick={() =>
                                              setKdsEditingIngredients(
                                                isEditingThis
                                                  ? null
                                                  : {
                                                      orderId: order.id,
                                                      itemIndex: originalIndex,
                                                    }
                                              )
                                            }
                                            className='flex items-center justify-center rounded hover:opacity-80'
                                            style={{
                                              backgroundColor: isEditingThis
                                                ? 'var(--color-accent)'
                                                : 'var(--color-background-accent)',
                                              color: isEditingThis
                                                ? 'var(--color-on-accent)'
                                                : 'var(--color-text)',
                                            }}
                                            title='Editar ingredientes'
                                          >
                                            <Beef size={18} />
                                          </button>
                                        )}
                                      </div>
                                    </div>

                                    {item.removed_ingredients &&
                                      item.removed_ingredients.length > 0 && (
                                        <div
                                          className='text-xs italic ml-4'
                                          style={{
                                            color: 'var(--color-primary)',
                                          }}
                                        >
                                          Sin:{' '}
                                          {item.removed_ingredients.join(', ')}
                                        </div>
                                      )}

                                    {/* Inline ingredient toggles */}
                                    {isEditingThis && (
                                      <div className='mt-2 flex flex-wrap gap-1'>
                                        {removableIngredients.map((ing) => {
                                          const isRemoved = (
                                            item.removed_ingredients || []
                                          ).includes(ing);
                                          return (
                                            <button
                                              key={ing}
                                              onClick={() =>
                                                toggleKdsOrderIngredient(
                                                  order.id,
                                                  originalIndex,
                                                  ing
                                                )
                                              }
                                              className='px-2 py-0.5 rounded text-xs font-medium transition-all'
                                              style={{
                                                backgroundColor: isRemoved
                                                  ? 'var(--color-primary)'
                                                  : 'var(--color-background)',
                                                color: isRemoved
                                                  ? 'var(--color-on-primary)'
                                                  : 'var(--color-text)',
                                                textDecoration: isRemoved
                                                  ? 'line-through'
                                                  : 'none',
                                              }}
                                            >
                                              {isRemoved ? 'SIN ' : ''}
                                              {ing}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              }
                            );
                          });

                          // Group standalone items by signature
                          type StandaloneGroup = {
                            items: {
                              item: KDSOrderItem;
                              originalIndex: number;
                            }[];
                            count: number;
                          };
                          const standaloneGroups = new Map<
                            string,
                            StandaloneGroup
                          >();

                          standaloneItems.forEach(({ item, originalIndex }) => {
                            const signature = getItemSignature(item);
                            const existing = standaloneGroups.get(signature);
                            if (existing) {
                              existing.items.push({ item, originalIndex });
                              existing.count += item.quantity;
                            } else {
                              standaloneGroups.set(signature, {
                                items: [{ item, originalIndex }],
                                count: item.quantity,
                              });
                            }
                          });

                          // Render grouped standalone items
                          let standaloneIdx = 0;
                          standaloneGroups.forEach(({ items, count }) => {
                            // Use first item for display, but track all indices
                            const { item, originalIndex } = items[0];
                            const removableIngredients =
                              getRemovableIngredientsForProduct(
                                item.product_name
                              );
                            const isEditingThis =
                              kdsEditingIngredients?.orderId === order.id &&
                              kdsEditingIngredients?.itemIndex ===
                                originalIndex;

                            elements.push(
                              <div
                                key={`standalone-${standaloneIdx++}`}
                                className='text-sm rounded-lg p-2'
                                style={{
                                  color: isPapasFritas(item) ? '#1c1917' : 'var(--color-text)',
                                  fontWeight: isPapasFritas(item) ? 800 : undefined,
                                  background: isPapasFritas(item)
                                    ? 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)'
                                    : isEditingThis
                                    ? 'var(--color-background-accent)'
                                    : 'transparent',
                                  borderLeft: isPapasFritas(item) ? '3px solid #b45309' : undefined,
                                }}
                              >
                                <div className='flex justify-between items-center'>
                                  <span>
                                    {count}x {item.product_name}
                                  </span>
                                  <div className='flex items-center gap-2'>
                                    <span className='opacity-60'>
                                      {formatPrice(item.product_price * count)}
                                    </span>
                                    {removableIngredients.length > 0 && (
                                      <button
                                        onClick={() =>
                                          setKdsEditingIngredients(
                                            isEditingThis
                                              ? null
                                              : {
                                                  orderId: order.id,
                                                  itemIndex: originalIndex,
                                                }
                                          )
                                        }
                                        className='flex items-center justify-center  rounded hover:opacity-80'
                                        style={{
                                          backgroundColor: isEditingThis
                                            ? 'var(--color-accent)'
                                            : 'var(--color-background-accent)',
                                          color: isEditingThis
                                            ? 'var(--color-on-accent)'
                                            : 'var(--color-text)',
                                        }}
                                        title='Editar ingredientes'
                                      >
                                        <Beef size={18} />
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {item.removed_ingredients &&
                                  item.removed_ingredients.length > 0 && (
                                    <div
                                      className='text-xs italic ml-4'
                                      style={{
                                        color: 'var(--color-primary)',
                                      }}
                                    >
                                      Sin: {item.removed_ingredients.join(', ')}
                                    </div>
                                  )}

                                {/* Inline ingredient toggles */}
                                {isEditingThis && (
                                  <div className='mt-2 flex flex-wrap gap-1'>
                                    {removableIngredients.map((ing) => {
                                      const isRemoved = (
                                        item.removed_ingredients || []
                                      ).includes(ing);
                                      return (
                                        <button
                                          key={ing}
                                          onClick={() =>
                                            toggleKdsOrderIngredient(
                                              order.id,
                                              originalIndex,
                                              ing
                                            )
                                          }
                                          className='px-2 py-0.5 rounded text-xs font-medium transition-all'
                                          style={{
                                            backgroundColor: isRemoved
                                              ? 'var(--color-primary)'
                                              : 'var(--color-background)',
                                            color: isRemoved
                                              ? 'var(--color-on-primary)'
                                              : 'var(--color-text)',
                                            textDecoration: isRemoved
                                              ? 'line-through'
                                              : 'none',
                                          }}
                                        >
                                          {isRemoved ? 'SIN ' : ''}
                                          {ing}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          });

                          return elements;
                        })()}
                      </div>

                      <div
                        className='flex flex-col justify-between items-center pt-3 border-t gap-2'
                        style={{
                          borderColor: 'var(--color-background-accent)',
                        }}
                      >
                        <div className='flex w-full justify-between items-center'>
                          <span
                            className='font-bold'
                            style={{ color: 'var(--color-primary)' }}
                          >
                            {formatPrice(order.total)}
                          </span>
                          {order.status === 'pending' && (
                            <button
                              onClick={() => loadOrderForEdit(order)}
                              className='flex rounded-lg transition-all hover:opacity-80 items-center justify-center'
                              style={{
                                backgroundColor:
                                  'var(--color-background-accent)',
                              }}
                              title='Editar pedido'
                            >
                              <Pencil
                                size={18}
                                style={{ color: 'var(--color-text)' }}
                              />
                            </button>
                          )}
                        </div>
                        <div>
                          {(order.status === 'pending' ||
                            order.status === 'on_delivery') && (
                            <div className='flex items-center gap-2'>
                              {/* For delivery orders: pending -> on_delivery -> completed */}
                              {order.order_type === 'delivery' ? (
                                order.status === 'pending' ? (
                                  <button
                                    onClick={() =>
                                      updateKdsOrderStatus(
                                        order.id,
                                        'on_delivery'
                                      )
                                    }
                                    className='px-3 py-1.5 rounded-lg text-sm font-semibold transition-all hover:opacity-90 flex items-center gap-1'
                                    style={{
                                      backgroundColor: '#3b82f6',
                                      color: 'white',
                                    }}
                                  >
                                    <Truck size={14} />
                                    Enviar
                                  </button>
                                ) : (
                                  <button
                                    onClick={() =>
                                      updateKdsOrderStatus(
                                        order.id,
                                        'completed'
                                      )
                                    }
                                    className='px-3 py-1.5 rounded-lg text-sm font-semibold transition-all hover:opacity-90'
                                    style={{
                                      backgroundColor: 'var(--color-primary)',
                                      color: 'var(--color-on-primary)',
                                    }}
                                  >
                                    Entregado
                                  </button>
                                )
                              ) : (
                                /* For pickup orders: pending -> completed directly */
                                <button
                                  onClick={() =>
                                    updateKdsOrderStatus(order.id, 'completed')
                                  }
                                  className='px-3 py-1.5 rounded-lg text-sm font-semibold transition-all hover:opacity-90'
                                  style={{
                                    backgroundColor: 'var(--color-primary)',
                                    color: 'var(--color-on-primary)',
                                  }}
                                >
                                  Marcar Entregado
                                </button>
                              )}
                              {/* Mark as Paid button for unpaid orders */}
                              {kdsUnpaidSales[order.sale_number] && (
                                <button
                                  onClick={() =>
                                    openKdsMarkPaidModal(order.sale_number)
                                  }
                                  className='px-3 py-1.5 rounded-lg text-sm font-semibold transition-all hover:opacity-90 flex items-center gap-1'
                                  style={{
                                    backgroundColor: 'var(--color-accent)',
                                    color: 'var(--color-on-accent)',
                                  }}
                                >
                                  <DollarSign size={14} />
                                  Cobrar
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* KDS Address Edit Modal */}
      {kdsEditingAddress && (
        <div className='fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4'>
          <div
            className='w-full max-w-md rounded-xl shadow-2xl overflow-hidden'
            style={{ backgroundColor: 'var(--color-background-secondary)' }}
          >
            <div
              className='px-6 py-4 flex items-center justify-between border-b'
              style={{ borderColor: 'var(--color-background-accent)' }}
            >
              <div className='flex items-center gap-3'>
                <Truck size={24} style={{ color: 'var(--color-primary)' }} />
                <h2
                  className='text-xl font-bold'
                  style={{ color: 'var(--color-text)' }}
                >
                  Dirección de Entrega
                </h2>
              </div>
              <button
                onClick={() => setKdsEditingAddress(null)}
                className='flex justify-center items-center p-1 rounded-lg hover:opacity-80 transition-opacity'
                style={{ backgroundColor: 'var(--color-background-accent)' }}
              >
                <X size={20} style={{ color: 'var(--color-text)' }} />
              </button>
            </div>

            <div className='p-6'>
              <input
                ref={kdsAddressInputRef}
                type='text'
                value={kdsAddressValue}
                onChange={(e) => setKdsAddressValue(e.target.value)}
                placeholder='Ej: Calle 4 e/ 5 y 7 n276'
                className='w-full p-3 rounded-lg text-lg mb-4'
                style={{
                  backgroundColor: 'var(--color-background)',
                  color: 'var(--color-text)',
                  border: '2px solid var(--color-background-accent)',
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    updateKdsOrderAddress(kdsEditingAddress, kdsAddressValue);
                  }
                }}
              />

              <div className='flex gap-3'>
                <button
                  onClick={() => setKdsEditingAddress(null)}
                  className='flex-1 py-3 rounded-lg font-bold'
                  style={{
                    backgroundColor: 'var(--color-background-accent)',
                    color: 'var(--color-text)',
                  }}
                >
                  Cancelar
                </button>
                <button
                  onClick={() =>
                    updateKdsOrderAddress(kdsEditingAddress, kdsAddressValue)
                  }
                  className='flex-1 py-3 rounded-lg font-bold'
                  style={{
                    backgroundColor: 'var(--color-primary)',
                    color: 'var(--color-on-primary)',
                  }}
                >
                  Guardar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* KDS Mark as Paid Modal */}
      {kdsMarkingPaid && kdsUnpaidSales[kdsMarkingPaid] && (
        <div className='fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm'>
          <div
            className='w-full max-w-md rounded-xl shadow-2xl overflow-hidden'
            style={{ backgroundColor: 'var(--color-background-secondary)' }}
          >
            <div
              className='px-6 py-4 flex items-center justify-between border-b'
              style={{ borderColor: 'var(--color-background-accent)' }}
            >
              <div className='flex items-center gap-3'>
                <DollarSign
                  size={24}
                  style={{ color: 'var(--color-primary)' }}
                />
                <h2
                  className='text-xl font-bold'
                  style={{ color: 'var(--color-text)' }}
                >
                  Cobrar Pedido
                </h2>
              </div>
              <button
                onClick={closeKdsMarkPaidModal}
                className='flex justify-center items-center p-1 rounded-lg hover:opacity-80 transition-opacity'
                style={{ backgroundColor: 'var(--color-background-accent)' }}
              >
                <X size={20} style={{ color: 'var(--color-text)' }} />
              </button>
            </div>

            <div className='p-6'>
              {/* Order info */}
              <div
                className='mb-4 p-3 rounded-lg'
                style={{ backgroundColor: 'var(--color-background-accent)' }}
              >
                <div
                  className='font-bold mb-1'
                  style={{ color: 'var(--color-text)' }}
                >
                  Pedido #{kdsMarkingPaid}
                </div>
                <div
                  className='text-2xl font-bold'
                  style={{ color: 'var(--color-primary)' }}
                >
                  {formatPrice(kdsUnpaidSales[kdsMarkingPaid].total_amount)}
                </div>
                {cashDuePesos(kdsUnpaidSales[kdsMarkingPaid].total_amount) !==
                  kdsUnpaidSales[kdsMarkingPaid].total_amount && (
                  <div
                    className='text-sm font-semibold'
                    style={{ color: 'var(--color-text)' }}
                  >
                    A cobrar:{' '}
                    {formatPrice(
                      cashDuePesos(kdsUnpaidSales[kdsMarkingPaid].total_amount)
                    )}
                  </div>
                )}
              </div>

              {/* Payment Method Selector */}
              <div className='grid grid-cols-2 gap-2 mb-4'>
                <button
                  onClick={() => setKdsMarkPaymentMethod('cash')}
                  className='py-2 px-3 rounded-lg font-semibold flex items-center justify-center gap-2 transition-all text-sm'
                  style={
                    kdsMarkPaymentMethod === 'cash'
                      ? {
                          backgroundColor: 'var(--color-primary)',
                          color: 'var(--color-on-primary)',
                        }
                      : {
                          backgroundColor: 'var(--color-background-accent)',
                          color: 'var(--color-text)',
                        }
                  }
                >
                  <Banknote size={16} />
                  Efectivo
                </button>
                <button
                  onClick={() => setKdsMarkPaymentMethod('online')}
                  className='py-2 px-3 rounded-lg font-semibold flex items-center justify-center gap-2 transition-all text-sm'
                  style={
                    kdsMarkPaymentMethod === 'online'
                      ? {
                          backgroundColor: 'var(--color-primary)',
                          color: 'var(--color-on-primary)',
                        }
                      : {
                          backgroundColor: 'var(--color-background-accent)',
                          color: 'var(--color-text)',
                        }
                  }
                >
                  <Smartphone size={16} />
                  Transferencia
                </button>
                <button
                  onClick={() => setKdsMarkPaymentMethod('card')}
                  className='py-2 px-3 rounded-lg font-semibold flex items-center justify-center gap-2 transition-all text-sm'
                  style={
                    kdsMarkPaymentMethod === 'card'
                      ? {
                          backgroundColor: 'var(--color-primary)',
                          color: 'var(--color-on-primary)',
                        }
                      : {
                          backgroundColor: 'var(--color-background-accent)',
                          color: 'var(--color-text)',
                        }
                  }
                >
                  <CreditCard size={16} />
                  Tarjeta
                </button>
                <button
                  onClick={() => setKdsMarkPaymentMethod('on_delivery')}
                  className='py-2 px-3 rounded-lg font-semibold flex items-center justify-center gap-2 transition-all text-sm'
                  style={
                    kdsMarkPaymentMethod === 'on_delivery'
                      ? {
                          backgroundColor: 'var(--color-primary)',
                          color: 'var(--color-on-primary)',
                        }
                      : {
                          backgroundColor: 'var(--color-background-accent)',
                          color: 'var(--color-text)',
                        }
                  }
                >
                  <Truck size={16} />
                  En Entrega
                </button>
              </div>

              {/* Cash Calculator */}
              {kdsMarkPaymentMethod === 'cash' && (
                <div className='mb-4'>
                  <div className='flex items-center justify-between mb-2'>
                    <span
                      className='text-sm'
                      style={{ color: 'var(--color-text)' }}
                    >
                      Efectivo Recibido:
                    </span>
                    <span
                      className='font-bold'
                      style={{ color: 'var(--color-text)' }}
                    >
                      {formatPrice(kdsMarkCashReceived)}
                    </span>
                  </div>

                  <div className='grid grid-cols-5 gap-2 mb-3'>
                    {BILLS.slice()
                      .reverse()
                      .map((denom) => (
                        <button
                          key={denom}
                          onClick={() => addKdsMarkCash(denom)}
                          className='py-2 rounded-lg text-xs font-semibold transition-all hover:opacity-80'
                          style={{
                            backgroundColor: 'var(--color-background-accent)',
                            color: 'var(--color-text)',
                          }}
                        >
                          {formatPrice(denom)}
                        </button>
                      ))}
                  </div>

                  <div className='flex gap-2 mb-3'>
                    <button
                      onClick={undoLastKdsMarkBill}
                      disabled={kdsMarkBillHistory.length === 0}
                      className='flex-1 py-2 rounded-lg text-sm font-semibold disabled:opacity-50'
                      style={{
                        backgroundColor: 'var(--color-background-accent)',
                        color: 'var(--color-text)',
                      }}
                    >
                      Deshacer
                    </button>
                    <button
                      onClick={resetKdsMarkCash}
                      disabled={kdsMarkCashReceived === 0}
                      className='flex-1 py-2 rounded-lg text-sm font-semibold disabled:opacity-50'
                      style={{
                        backgroundColor: 'var(--color-background-accent)',
                        color: 'var(--color-text)',
                      }}
                    >
                      Reiniciar
                    </button>
                  </div>

                  {kdsMarkCashReceived >=
                    cashDuePesos(kdsUnpaidSales[kdsMarkingPaid].total_amount) && (
                    <div
                      className='p-3 rounded-lg'
                      style={{
                        backgroundColor: 'var(--color-background-accent)',
                      }}
                    >
                      <div
                        className='flex justify-between mb-2'
                        style={{ color: 'var(--color-text)' }}
                      >
                        <span>Cambio:</span>
                        <span className='font-bold'>
                          {formatPrice(kdsMarkChange)}
                        </span>
                      </div>
                      {kdsMarkChangeBreakdown && kdsMarkChange > 0 && (
                        <div className='flex flex-wrap gap-1'>
                          {kdsMarkChangeBreakdown.map((b, idx) => (
                            <span
                              key={idx}
                              className='text-xs px-2 py-1 rounded'
                              style={{
                                backgroundColor: 'var(--color-accent)',
                                color: 'var(--color-on-accent)',
                              }}
                            >
                              {b.quantity}x {formatPrice(b.bill_value)}
                            </span>
                          ))}
                        </div>
                      )}
                      {!kdsMarkChangeBreakdown && kdsMarkChange > 0 && (
                        <div
                          className='text-xs text-center opacity-70'
                          style={{ color: 'var(--color-text)' }}
                        >
                          No se puede dar cambio exacto
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Confirm Button */}
              <button
                onClick={handleKdsMarkAsPaid}
                disabled={!canKdsMarkAsPaid()}
                className='w-full py-3 rounded-lg font-bold disabled:opacity-50 disabled:cursor-not-allowed'
                style={{
                  backgroundColor: 'var(--color-primary)',
                  color: 'var(--color-on-primary)',
                }}
              >
                Confirmar Pago
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Ingredient Customization Modal */}
      {showIngredientModal && customizingProduct && (
        <div className='fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm'>
          <div
            className='w-full max-w-md rounded-xl shadow-2xl overflow-hidden'
            style={{ backgroundColor: 'var(--color-background-secondary)' }}
          >
            <div
              className='px-6 py-4 flex items-center justify-between border-b'
              style={{ borderColor: 'var(--color-background-accent)' }}
            >
              <div>
                <h2
                  className='text-xl font-bold'
                  style={{ color: 'var(--color-text)' }}
                >
                  {customizingProduct.name}
                </h2>
                <p
                  className='text-lg font-bold'
                  style={{ color: 'var(--color-accent)' }}
                >
                  {formatPrice(
                    customizingProduct.price +
                      ingredientsList
                        .filter((ing) => ing.is_variable)
                        .reduce(
                          (sum, ing) =>
                            sum +
                            (ing.selected_quantity ?? 0) *
                              (ing.price_per_unit ?? 0),
                          0
                        )
                  )}
                </p>
              </div>
              <button
                onClick={cancelCustomization}
                className='flex justify-center items-center p-1 rounded-lg hover:opacity-80 transition-opacity'
                style={{ backgroundColor: 'var(--color-background-accent)' }}
              >
                <X size={20} style={{ color: 'var(--color-text)' }} />
              </button>
            </div>

            <div className='p-6'>
              {/* Removable ingredients section */}
              {ingredientsList.filter((ing) => !ing.is_variable).length > 0 && (
                <>
                  <p
                    className='text-sm mb-4 opacity-70'
                    style={{ color: 'var(--color-text)' }}
                  >
                    Selecciona los ingredientes a quitar:
                  </p>

                  <div className='space-y-3 mb-6'>
                    {ingredientsList
                      .filter((ing) => !ing.is_variable)
                      .map((ingredient) => (
                        <button
                          key={ingredient.id}
                          onClick={() => toggleIngredient(ingredient.id)}
                          className='w-full flex items-center justify-between p-3 rounded-lg transition-all'
                          style={{
                            backgroundColor: ingredient.removed
                              ? 'var(--color-primary)'
                              : 'var(--color-background)',
                            color: ingredient.removed
                              ? 'var(--color-on-primary)'
                              : 'var(--color-text)',
                          }}
                        >
                          <span
                            className={ingredient.removed ? 'line-through' : ''}
                          >
                            {ingredient.name}
                          </span>
                          {ingredient.removed && (
                            <span className='text-sm font-semibold'>SIN</span>
                          )}
                        </button>
                      ))}
                  </div>
                </>
              )}

              {/* Variable quantity ingredients section */}
              {ingredientsList.filter((ing) => ing.is_variable).length > 0 && (
                <>
                  <p
                    className='text-sm mb-4 opacity-70'
                    style={{ color: 'var(--color-text)' }}
                  >
                    Cantidad de extras:
                  </p>

                  <div className='space-y-3 mb-6'>
                    {ingredientsList
                      .filter((ing) => ing.is_variable)
                      .map((ingredient) => (
                        <div
                          key={ingredient.id}
                          className='flex items-center justify-between p-3 rounded-lg'
                          style={{
                            backgroundColor: 'var(--color-background)',
                          }}
                        >
                          <div>
                            <span style={{ color: 'var(--color-text)' }}>
                              {ingredient.name}
                            </span>
                            <span
                              className='ml-2 text-sm opacity-70'
                              style={{ color: 'var(--color-text)' }}
                            >
                              (+{formatPrice(ingredient.price_per_unit ?? 0)}
                              /u)
                            </span>
                          </div>
                          <div className='flex items-center gap-2'>
                            <button
                              onClick={() =>
                                updateVariableIngredientQuantity(
                                  ingredient.id,
                                  -1
                                )
                              }
                              disabled={
                                (ingredient.selected_quantity ?? 0) <=
                                (ingredient.min_quantity ?? 0)
                              }
                              className='w-8 h-8 flex items-center justify-center rounded-lg font-bold transition-opacity disabled:opacity-30'
                              style={{
                                backgroundColor: 'var(--color-primary)',
                                color: 'var(--color-on-primary)',
                              }}
                            >
                              -
                            </button>
                            <span
                              className='w-8 text-center font-bold'
                              style={{ color: 'var(--color-text)' }}
                            >
                              {ingredient.selected_quantity ?? 0}
                            </span>
                            <button
                              onClick={() =>
                                updateVariableIngredientQuantity(
                                  ingredient.id,
                                  1
                                )
                              }
                              disabled={
                                (ingredient.selected_quantity ?? 0) >=
                                (ingredient.max_quantity ?? 99)
                              }
                              className='w-8 h-8 flex items-center justify-center rounded-lg font-bold transition-opacity disabled:opacity-30'
                              style={{
                                backgroundColor: 'var(--color-primary)',
                                color: 'var(--color-on-primary)',
                              }}
                            >
                              +
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                </>
              )}

              <div className='flex gap-3'>
                <button
                  onClick={cancelCustomization}
                  className='flex-1 py-3 rounded-lg font-bold'
                  style={{
                    backgroundColor: 'var(--color-background-accent)',
                    color: 'var(--color-text)',
                  }}
                >
                  Cancelar
                </button>
                <button
                  onClick={confirmCustomization}
                  className='flex-1 py-3 rounded-lg font-bold'
                  style={{
                    backgroundColor: 'var(--color-accent)',
                    color: 'var(--color-on-accent)',
                  }}
                >
                  Agregar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Combo Customization Modal */}
      {showComboModal && customizingCombo && (
        <div className='fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm'>
          <div
            className='w-full max-w-lg max-h-[90vh] overflow-auto rounded-xl shadow-2xl'
            style={{ backgroundColor: 'var(--color-background-secondary)' }}
          >
            <div
              className='px-6 py-4 flex items-center justify-between border-b sticky top-0 z-10'
              style={{
                borderColor: 'var(--color-background-accent)',
                backgroundColor: 'var(--color-background-secondary)',
              }}
            >
              <div>
                <h2
                  className='text-xl font-bold'
                  style={{ color: 'var(--color-text)' }}
                >
                  {customizingCombo.name}
                </h2>
                <p
                  className='text-2xl font-bold'
                  style={{ color: 'var(--color-accent)' }}
                >
                  {formatPrice(comboPrice)}
                </p>
              </div>
              <button
                onClick={cancelComboSelection}
                className='flex justify-center items-center p-1 rounded-lg hover:opacity-80 transition-opacity'
                style={{ backgroundColor: 'var(--color-background-accent)' }}
              >
                <X size={20} style={{ color: 'var(--color-text)' }} />
              </button>
            </div>

            <div className='p-6 space-y-6'>
              {customizingCombo.slots.map((slot) => {
                const slotProducts = comboSlotProducts[slot.id] || [];
                const slotSelections = comboSelections.filter(
                  (s) => s.slotId === slot.id
                );

                return (
                  <div key={slot.id}>
                    <h3
                      className='font-semibold mb-2'
                      style={{ color: 'var(--color-text)' }}
                    >
                      {slot.name} {slot.quantity > 1 && `(x${slot.quantity})`}
                    </h3>

                    {slotSelections.map((selection, selIndex) => (
                      <div
                        key={`${slot.id}-${selIndex}`}
                        className='mb-4 p-3 rounded-lg'
                        style={{
                          backgroundColor: 'var(--color-background)',
                        }}
                      >
                        {slot.quantity > 1 && (
                          <p
                            className='text-xs mb-2 opacity-60'
                            style={{ color: 'var(--color-text)' }}
                          >
                            Opción {selIndex + 1}
                          </p>
                        )}

                        {/* Product selector for dynamic slots */}
                        {slot.is_dynamic && slotProducts.length > 1 ? (
                          <select
                            value={selection.productId}
                            onChange={(e) =>
                              updateComboSelection(
                                slot.id,
                                selIndex,
                                e.target.value
                              )
                            }
                            className='w-full p-2 rounded mb-2'
                            style={{
                              backgroundColor:
                                'var(--color-background-secondary)',
                              color: 'var(--color-text)',
                              border:
                                '1px solid var(--color-background-accent)',
                            }}
                          >
                            {slotProducts.map((product) => (
                              <option key={product.id} value={product.id}>
                                {product.name} - {formatPrice(product.price)}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <p
                            className='font-medium mb-2'
                            style={{ color: 'var(--color-text)' }}
                          >
                            {selection.productName}
                          </p>
                        )}

                        {/* Ingredient toggles for this product */}
                        {(() => {
                          const removableIngredients =
                            productRemovableIngredients[
                              selection.productName
                            ] || [];

                          if (removableIngredients.length === 0) return null;

                          return (
                            <div className='mt-2'>
                              <p
                                className='text-xs mb-1 opacity-60'
                                style={{ color: 'var(--color-text)' }}
                              >
                                Ingredientes:
                              </p>
                              <div className='flex flex-wrap gap-1'>
                                {removableIngredients.map((ing) => {
                                  const isRemoved =
                                    selection.removedIngredients.includes(ing);
                                  return (
                                    <button
                                      key={ing}
                                      onClick={() => {
                                        // Toggle ingredient in comboSelections
                                        setComboSelections((prev) =>
                                          prev.map((sel) => {
                                            // Find matching selection
                                            const matchingSelections =
                                              prev.filter(
                                                (s) => s.slotId === slot.id
                                              );
                                            const matchIndex =
                                              matchingSelections.indexOf(sel);
                                            if (
                                              sel.slotId === slot.id &&
                                              matchIndex === selIndex
                                            ) {
                                              const newRemoved = isRemoved
                                                ? sel.removedIngredients.filter(
                                                    (i) => i !== ing
                                                  )
                                                : [
                                                    ...sel.removedIngredients,
                                                    ing,
                                                  ];
                                              return {
                                                ...sel,
                                                removedIngredients: newRemoved,
                                              };
                                            }
                                            return sel;
                                          })
                                        );
                                      }}
                                      className='px-2 py-0.5 rounded text-xs font-medium transition-all'
                                      style={{
                                        backgroundColor: isRemoved
                                          ? 'var(--color-primary)'
                                          : 'var(--color-background-secondary)',
                                        color: isRemoved
                                          ? 'var(--color-on-primary)'
                                          : 'var(--color-text)',
                                        textDecoration: isRemoved
                                          ? 'line-through'
                                          : 'none',
                                      }}
                                    >
                                      {isRemoved ? 'SIN ' : ''}
                                      {ing}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })()}

                        {(() => {
                          const variableLinks = getProductMateriaPrimaCached(
                            selection.productId
                          ).filter((link) => link.is_variable);
                          if (variableLinks.length === 0) return null;
                          return (
                            <div className='mt-3 space-y-2'>
                              {variableLinks.map((link) => {
                                const selected =
                                  selection.variableIngredients?.find(
                                    (item) =>
                                      item.materia_prima_id ===
                                      link.materia_prima_id
                                  );
                                const quantity =
                                  selected?.quantity ??
                                  link.default_quantity ??
                                  1;
                                const mp = materiaPrima.find(
                                  (item) => item.id === link.materia_prima_id
                                );
                                return (
                                  <div
                                    key={link.materia_prima_id}
                                    className='flex items-center justify-between gap-2'
                                  >
                                    <span
                                      className='text-sm'
                                      style={{ color: 'var(--color-text)' }}
                                    >
                                      {mp?.name || 'Ingrediente'}
                                    </span>
                                    <div className='flex items-center gap-2'>
                                      <button
                                        onClick={() => {
                                          const next = Math.max(
                                            link.min_quantity ?? 0,
                                            quantity - 1
                                          );
                                          setComboSelections((prev) =>
                                            prev.map((sel) => {
                                              const matching = prev.filter(
                                                (item) =>
                                                  item.slotId === slot.id
                                              );
                                              if (
                                                sel.slotId !== slot.id ||
                                                matching.indexOf(sel) !==
                                                  selIndex
                                              ) {
                                                return sel;
                                              }
                                              const others = (
                                                sel.variableIngredients || []
                                              ).filter(
                                                (item) =>
                                                  item.materia_prima_id !==
                                                  link.materia_prima_id
                                              );
                                              return {
                                                ...sel,
                                                variableIngredients: [
                                                  ...others,
                                                  {
                                                    materia_prima_id:
                                                      link.materia_prima_id,
                                                    name:
                                                      mp?.name ||
                                                      'Ingrediente',
                                                    quantity: next,
                                                    unit_price:
                                                      link.price_per_unit ?? 0,
                                                  },
                                                ],
                                              };
                                            })
                                          );
                                        }}
                                        className='w-8 h-8 rounded-lg font-bold'
                                        style={{
                                          backgroundColor:
                                            'var(--color-primary)',
                                          color: 'var(--color-on-primary)',
                                        }}
                                      >
                                        -
                                      </button>
                                      <span className='w-6 text-center font-bold'>
                                        {quantity}
                                      </span>
                                      <button
                                        onClick={() => {
                                          const next = Math.min(
                                            link.max_quantity ?? 99,
                                            quantity + 1
                                          );
                                          setComboSelections((prev) =>
                                            prev.map((sel) => {
                                              const matching = prev.filter(
                                                (item) =>
                                                  item.slotId === slot.id
                                              );
                                              if (
                                                sel.slotId !== slot.id ||
                                                matching.indexOf(sel) !==
                                                  selIndex
                                              ) {
                                                return sel;
                                              }
                                              const others = (
                                                sel.variableIngredients || []
                                              ).filter(
                                                (item) =>
                                                  item.materia_prima_id !==
                                                  link.materia_prima_id
                                              );
                                              return {
                                                ...sel,
                                                variableIngredients: [
                                                  ...others,
                                                  {
                                                    materia_prima_id:
                                                      link.materia_prima_id,
                                                    name:
                                                      mp?.name ||
                                                      'Ingrediente',
                                                    quantity: next,
                                                    unit_price:
                                                      link.price_per_unit ?? 0,
                                                  },
                                                ],
                                              };
                                            })
                                          );
                                        }}
                                        className='w-8 h-8 rounded-lg font-bold'
                                        style={{
                                          backgroundColor:
                                            'var(--color-primary)',
                                          color: 'var(--color-on-primary)',
                                        }}
                                      >
                                        +
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })()}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>

            <div
              className='px-6 py-4 border-t sticky bottom-0'
              style={{
                borderColor: 'var(--color-background-accent)',
                backgroundColor: 'var(--color-background-secondary)',
              }}
            >
              <div className='flex gap-3'>
                <button
                  onClick={cancelComboSelection}
                  className='flex-1 py-3 rounded-lg font-bold'
                  style={{
                    backgroundColor: 'var(--color-background-accent)',
                    color: 'var(--color-text)',
                  }}
                >
                  Cancelar
                </button>
                <button
                  onClick={confirmComboSelection}
                  className='flex-1 py-3 rounded-lg font-bold'
                  style={{
                    backgroundColor: 'var(--color-accent)',
                    color: 'var(--color-on-accent)',
                  }}
                >
                  Agregar - {formatPrice(comboPrice)}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Edit Order Modal */}
      {showEditModal && editingKdsOrder && (
        <div className='fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4'>
          <div
            className='w-full h-full md:max-w-2xl md:max-h-[90vh] md:rounded-xl flex flex-col overflow-hidden'
            style={{ backgroundColor: 'var(--color-background)' }}
          >
            {/* Header */}
            <div
              className='px-6 py-4 flex items-center justify-between border-b shrink-0'
              style={{
                borderColor: 'var(--color-background-accent)',
                backgroundColor: 'var(--color-background-secondary)',
              }}
            >
              <div className='flex items-center gap-3'>
                <Pencil size={24} style={{ color: 'var(--color-primary)' }} />
                <h2
                  className='text-xl font-bold'
                  style={{ color: 'var(--color-text)' }}
                >
                  Editar Pedido #{editingKdsOrder.sale_number}
                </h2>
              </div>
              <button
                onClick={closeEditModal}
                className='flex justify-center items-center p-2 rounded-lg hover:opacity-80 transition-opacity'
                style={{ backgroundColor: 'var(--color-background-accent)' }}
              >
                <X size={24} style={{ color: 'var(--color-text)' }} />
              </button>
            </div>

            {/* Content */}
            <div className='flex-1 overflow-auto p-6'>
              {/* Scheduled Time */}
              <div
                className='mb-6 p-4 rounded-lg'
                style={{ backgroundColor: 'var(--color-background-secondary)' }}
              >
                <label
                  className='block text-sm font-semibold mb-2'
                  style={{ color: 'var(--color-text)' }}
                >
                  <Clock
                    size={16}
                    className='inline mr-2'
                    style={{ color: 'var(--color-accent)' }}
                  />
                  Hora de Entrega
                </label>
                <input
                  type='text'
                  inputMode='numeric'
                  placeholder='HH:MM (ej: 20:30)'
                  value={editScheduledTime}
                  onChange={(e) =>
                    setEditScheduledTime(formatScheduledTimeInput(e.target.value))
                  }
                  className='w-full p-3 rounded-lg text-lg'
                  style={{
                    backgroundColor: 'var(--color-background)',
                    color: 'var(--color-text)',
                    border: `2px solid ${
                      editScheduledTime && !isValidScheduledTime(editScheduledTime)
                        ? '#ef4444'
                        : 'var(--color-background-accent)'
                    }`,
                  }}
                />
                {editScheduledTime && !isValidScheduledTime(editScheduledTime) && (
                  <p className='mt-2 text-sm' style={{ color: '#ef4444' }}>
                    Hora inválida
                  </p>
                )}
                {editScheduledTime && (
                  <button
                    onClick={() => setEditScheduledTime('')}
                    className='mt-2 text-sm underline'
                    style={{ color: 'var(--color-primary)' }}
                  >
                    Quitar hora programada (ASAP)
                  </button>
                )}
              </div>

              {/* Customer Name */}
              <div
                className='mb-6 p-4 rounded-lg'
                style={{ backgroundColor: 'var(--color-background-secondary)' }}
              >
                <label
                  className='block text-sm font-semibold mb-2'
                  style={{ color: 'var(--color-text)' }}
                >
                  <User
                    size={16}
                    className='inline mr-2'
                    style={{ color: 'var(--color-accent)' }}
                  />
                  Nombre del Cliente
                </label>
                <input
                  type='text'
                  value={editCustomerName}
                  onChange={(e) =>
                    setEditCustomerName(capitalizeCustomerName(e.target.value))
                  }
                  placeholder='Ej: Juan'
                  className='w-full p-3 rounded-lg text-lg'
                  style={{
                    backgroundColor: 'var(--color-background)',
                    color: 'var(--color-text)',
                    border: '2px solid var(--color-background-accent)',
                  }}
                />
              </div>

              {/* Order Type */}
              <div
                className='mb-6 p-4 rounded-lg'
                style={{ backgroundColor: 'var(--color-background-secondary)' }}
              >
                <label
                  className='block text-sm font-semibold mb-2'
                  style={{ color: 'var(--color-text)' }}
                >
                  Tipo de Entrega
                </label>
                <div className='flex gap-3'>
                  <button
                    onClick={() => setEditOrderType('pickup')}
                    className='flex-1 flex items-center justify-center gap-2 p-3 rounded-lg font-semibold text-lg transition-all'
                    style={{
                      backgroundColor:
                        editOrderType === 'pickup'
                          ? 'var(--color-accent)'
                          : 'var(--color-background)',
                      color:
                        editOrderType === 'pickup'
                          ? 'var(--color-on-accent)'
                          : 'var(--color-text)',
                    }}
                  >
                    <Home size={20} />
                    Retiro
                  </button>
                  <button
                    onClick={() => setEditOrderType('delivery')}
                    className='flex-1 flex items-center justify-center gap-2 p-3 rounded-lg font-semibold text-lg transition-all'
                    style={{
                      backgroundColor:
                        editOrderType === 'delivery'
                          ? 'var(--color-accent)'
                          : 'var(--color-background)',
                      color:
                        editOrderType === 'delivery'
                          ? 'var(--color-on-accent)'
                          : 'var(--color-text)',
                    }}
                  >
                    <Truck size={20} />
                    Delivery
                  </button>
                </div>
              </div>

              {/* Delivery Address - only show when delivery is selected */}
              {editOrderType === 'delivery' && (
                <div
                  className='mb-6 p-4 rounded-lg'
                  style={{
                    backgroundColor: 'var(--color-background-secondary)',
                  }}
                >
                  <label
                    className='block text-sm font-semibold mb-2'
                    style={{ color: 'var(--color-text)' }}
                  >
                    <Truck
                      size={16}
                      className='inline mr-2'
                      style={{ color: 'var(--color-accent)' }}
                    />
                    Dirección de Entrega
                  </label>
                  <input
                    type='text'
                    value={editDeliveryAddress}
                    onChange={(e) => setEditDeliveryAddress(e.target.value)}
                    placeholder='Ej: Calle 4 e/ 5 y 7 n276'
                    className='w-full p-3 rounded-lg text-lg'
                    style={{
                      backgroundColor: 'var(--color-background)',
                      color: 'var(--color-text)',
                      border: '2px solid var(--color-background-accent)',
                    }}
                  />
                </div>
              )}

              {/* Items */}
              <div className='space-y-4'>
                {editModalItems.length === 0 ? (
                  <div
                    className='text-center py-8 opacity-60'
                    style={{ color: 'var(--color-text)' }}
                  >
                    No hay productos en este pedido
                  </div>
                ) : (
                  editModalItems.map((item, index) => {
                    const removableIngredients =
                      getRemovableIngredientsForProduct(item.product_name);
                    return (
                      <div
                        key={index}
                        className='p-4 rounded-lg'
                        style={{
                          backgroundColor: 'var(--color-background-secondary)',
                        }}
                      >
                        <div className='flex items-center justify-between mb-3'>
                          <div>
                            <span
                              className='font-bold text-lg'
                              style={{ color: 'var(--color-text)' }}
                            >
                              {item.product_name}
                            </span>
                            <span
                              className='ml-2 opacity-60'
                              style={{ color: 'var(--color-text)' }}
                            >
                              {formatPrice(item.product_price)} c/u
                            </span>
                          </div>
                          <div className='flex items-center gap-3'>
                            <button
                              onClick={() => updateEditItemQuantity(index, -1)}
                              className='w-10 h-10 rounded-lg font-bold text-xl flex items-center justify-center'
                              style={{
                                backgroundColor: 'var(--color-primary)',
                                color: 'var(--color-on-primary)',
                              }}
                            >
                              -
                            </button>
                            <span
                              className='text-xl font-bold w-8 text-center'
                              style={{ color: 'var(--color-text)' }}
                            >
                              {item.quantity}
                            </span>
                            <button
                              onClick={() => updateEditItemQuantity(index, 1)}
                              className='w-10 h-10 rounded-lg font-bold text-xl flex items-center justify-center'
                              style={{
                                backgroundColor: 'var(--color-primary)',
                                color: 'var(--color-on-primary)',
                              }}
                            >
                              +
                            </button>
                          </div>
                        </div>

                        {/* Show removed ingredients and customize button */}
                        <div className='mt-3 pt-3 border-t border-opacity-20 flex items-center justify-between'>
                          <div className='flex-1'>
                            {item.removed_ingredients &&
                            item.removed_ingredients.length > 0 ? (
                              <div
                                className='text-sm italic'
                                style={{ color: 'var(--color-primary)' }}
                              >
                                Sin: {item.removed_ingredients.join(', ')}
                              </div>
                            ) : (
                              <div
                                className='text-sm opacity-50'
                                style={{ color: 'var(--color-text)' }}
                              >
                                Sin modificaciones
                              </div>
                            )}
                          </div>
                          {removableIngredients.length > 0 && (
                            <button
                              onClick={() => openEditIngredientModal(index)}
                              className='px-3 py-1.5 rounded-lg text-sm font-semibold flex items-center gap-1'
                              style={{
                                backgroundColor: 'var(--color-accent)',
                                color: 'var(--color-on-accent)',
                              }}
                            >
                              <Beef size={14} />
                              Personalizar
                            </button>
                          )}
                        </div>

                        {/* Subtotal */}
                        <div
                          className='mt-3 text-right font-bold'
                          style={{ color: 'var(--color-accent)' }}
                        >
                          {formatPrice(item.product_price * item.quantity)}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Footer */}
            <div
              className='px-6 py-4 border-t shrink-0'
              style={{
                borderColor: 'var(--color-background-accent)',
                backgroundColor: 'var(--color-background-secondary)',
              }}
            >
              <div className='flex items-center justify-between mb-4'>
                <span
                  className='text-lg font-semibold'
                  style={{ color: 'var(--color-text)' }}
                >
                  Total
                </span>
                <span
                  className='text-2xl font-bold'
                  style={{ color: 'var(--color-primary)' }}
                >
                  {formatPrice(editSaleTotal(editModalItems, editDeliveryCharge))}
                </span>
              </div>
              <div className='flex gap-3'>
                <button
                  onClick={closeEditModal}
                  className='flex-1 py-4 rounded-lg font-bold text-lg'
                  style={{
                    backgroundColor: 'var(--color-background-accent)',
                    color: 'var(--color-text)',
                  }}
                >
                  Cancelar
                </button>
                <button
                  onClick={saveOrderEdit}
                  disabled={
                    editModalItems.length === 0 ||
                    (editScheduledTime !== '' &&
                      !isValidScheduledTime(editScheduledTime))
                  }
                  className='flex-1 py-4 rounded-lg font-bold text-lg disabled:opacity-50'
                  style={{
                    backgroundColor: 'var(--color-accent)',
                    color: 'var(--color-on-accent)',
                  }}
                >
                  Guardar Cambios
                </button>
              </div>
            </div>

            {/* Ingredient Sub-Modal */}
            {editIngredientItemIndex !== null && (
              <div className='absolute inset-0 flex items-center justify-center bg-black/50 backdrop-blur-sm z-10'>
                <div
                  className='w-full max-w-md rounded-xl shadow-2xl overflow-hidden mx-4'
                  style={{
                    backgroundColor: 'var(--color-background-secondary)',
                  }}
                >
                  <div
                    className='px-6 py-4 flex items-center justify-between border-b'
                    style={{ borderColor: 'var(--color-background-accent)' }}
                  >
                    <h3
                      className='text-xl font-bold'
                      style={{ color: 'var(--color-text)' }}
                    >
                      {editModalItems[editIngredientItemIndex]?.product_name}
                    </h3>
                    <button
                      onClick={cancelEditIngredients}
                      className='flex justify-center items-center p-1 rounded-lg hover:opacity-80 transition-opacity'
                      style={{
                        backgroundColor: 'var(--color-background-accent)',
                      }}
                    >
                      <X size={20} style={{ color: 'var(--color-text)' }} />
                    </button>
                  </div>

                  <div className='p-6'>
                    <p
                      className='text-sm mb-4 opacity-70'
                      style={{ color: 'var(--color-text)' }}
                    >
                      Selecciona los ingredientes a quitar:
                    </p>

                    <div className='space-y-3 mb-6'>
                      {editIngredientsList.map((ingredient) => (
                        <button
                          key={ingredient.name}
                          onClick={() => toggleEditIngredient(ingredient.name)}
                          className='w-full flex items-center justify-between p-3 rounded-lg transition-all'
                          style={{
                            backgroundColor: ingredient.removed
                              ? 'var(--color-primary)'
                              : 'var(--color-background)',
                            color: ingredient.removed
                              ? 'var(--color-on-primary)'
                              : 'var(--color-text)',
                          }}
                        >
                          <span
                            className={ingredient.removed ? 'line-through' : ''}
                          >
                            {ingredient.name}
                          </span>
                          {ingredient.removed && (
                            <span className='text-sm font-semibold'>SIN</span>
                          )}
                        </button>
                      ))}
                    </div>

                    <div className='flex gap-3'>
                      <button
                        onClick={cancelEditIngredients}
                        className='flex-1 py-3 rounded-lg font-bold'
                        style={{
                          backgroundColor: 'var(--color-background-accent)',
                          color: 'var(--color-text)',
                        }}
                      >
                        Cancelar
                      </button>
                      <button
                        onClick={confirmEditIngredients}
                        className='flex-1 py-3 rounded-lg font-bold'
                        style={{
                          backgroundColor: 'var(--color-accent)',
                          color: 'var(--color-on-accent)',
                        }}
                      >
                        Confirmar
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

    </>
  );
  if (!SSB_MEASURE) return posTree;
  return (
    <Profiler id='pos' onRender={countPosCommit}>
      {posTree}
    </Profiler>
  );
}
