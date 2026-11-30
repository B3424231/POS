/**
 * Core Data Structures for POS Optimization
 */

// 1. Stack for Undo Operations (e.g. undoing cart items)
export class UndoStack {
  constructor() {
    this.items = [];
  }
  push(item) {
    this.items.push(item);
  }
  pop() {
    if (this.isEmpty()) return null;
    return this.items.pop();
  }
  peek() {
    if (this.isEmpty()) return null;
    return this.items[this.items.length - 1];
  }
  isEmpty() {
    return this.items.length === 0;
  }
  clear() {
    this.items = [];
  }
}

// 2. Queue for Job Processing (e.g. async checkout, print jobs)
export class JobQueue {
  constructor() {
    this.items = [];
  }
  enqueue(element) {
    this.items.push(element);
  }
  dequeue() {
    if (this.isEmpty()) return null;
    return this.items.shift();
  }
  peek() {
    if (this.isEmpty()) return null;
    return this.items[0];
  }
  isEmpty() {
    return this.items.length === 0;
  }
}

// 3. Priority Queue / Min-Heap for Low-Stock Alerts
// Items with the lowest stock relative to reorder level get priority
export class StockAlertHeap {
  constructor() {
    this.heap = [];
  }

  // Priority based on how far below reorder level we are
  // Lower value = higher priority (more urgent)
  getPriority(product) {
    return product.stock - product.reorderLevel;
  }

  insert(product) {
    this.heap.push(product);
    this.bubbleUp(this.heap.length - 1);
  }

  extractMin() {
    if (this.heap.length === 0) return null;
    if (this.heap.length === 1) return this.heap.pop();
    
    const min = this.heap[0];
    this.heap[0] = this.heap.pop();
    this.bubbleDown(0);
    return min;
  }

  bubbleUp(index) {
    while (index > 0) {
      let parentIndex = Math.floor((index - 1) / 2);
      if (this.getPriority(this.heap[index]) >= this.getPriority(this.heap[parentIndex])) break;
      
      // Swap
      [this.heap[index], this.heap[parentIndex]] = [this.heap[parentIndex], this.heap[index]];
      index = parentIndex;
    }
  }

  bubbleDown(index) {
    const length = this.heap.length;
    while (true) {
      let leftChild = 2 * index + 1;
      let rightChild = 2 * index + 2;
      let smallest = index;

      if (leftChild < length && this.getPriority(this.heap[leftChild]) < this.getPriority(this.heap[smallest])) {
        smallest = leftChild;
      }
      if (rightChild < length && this.getPriority(this.heap[rightChild]) < this.getPriority(this.heap[smallest])) {
        smallest = rightChild;
      }

      if (smallest === index) break;

      // Swap
      [this.heap[index], this.heap[smallest]] = [this.heap[smallest], this.heap[index]];
      index = smallest;
    }
  }
  
  isEmpty() {
    return this.heap.length === 0;
  }
}

// 4. Tree for Product Category Hierarchy
export class CategoryNode {
  constructor(name) {
    this.name = name;
    this.children = [];
  }
  addChild(childNode) {
    this.children.push(childNode);
  }
}
export class CategoryTree {
  constructor(rootName = "Root") {
    this.root = new CategoryNode(rootName);
  }
  // Simplified traversal
  findCategory(name, node = this.root) {
    if (node.name === name) return node;
    for (let child of node.children) {
      const found = this.findCategory(name, child);
      if (found) return found;
    }
    return null;
  }
}

// 5. Graph for Warehouse/Branch Routing
export class LocationGraph {
  constructor() {
    this.adjacencyList = new Map();
  }
  addLocation(location) {
    if (!this.adjacencyList.has(location)) {
      this.adjacencyList.set(location, []);
    }
  }
  addRoute(source, destination) {
    if (this.adjacencyList.has(source) && this.adjacencyList.has(destination)) {
      this.adjacencyList.get(source).push(destination);
      // Assuming undirected for branch transfers
      this.adjacencyList.get(destination).push(source);
    }
  }
  getRoutes(location) {
    return this.adjacencyList.get(location) || [];
  }
}

// 6. Linked List for dynamic inventory records stream
export class Node {
  constructor(data) {
    this.data = data;
    this.next = null;
  }
}
export class InventoryLogList {
  constructor() {
    this.head = null;
    this.tail = null;
  }
  append(data) {
    const newNode = new Node(data);
    if (!this.head) {
      this.head = newNode;
      this.tail = newNode;
    } else {
      this.tail.next = newNode;
      this.tail = newNode;
    }
  }
  toArray() {
    const arr = [];
    let current = this.head;
    while (current) {
      arr.push(current.data);
      current = current.next;
    }
    return arr;
  }
}

// 7. Hash indexes for fast record lookup and grouped filtering.
export class RecordIndex {
  constructor(getKey = item => item.id) {
    this.getKey = getKey;
    this.byId = new Map();
    this.groups = new Map();
  }

  rebuild(items = [], groupKeys = []) {
    this.byId.clear();
    this.groups.clear();

    groupKeys.forEach(key => this.groups.set(key, new Map()));

    items.forEach(item => {
      const id = this.getKey(item);
      if (id) this.byId.set(String(id), item);

      groupKeys.forEach(key => {
        const groupValue = item[key] || '';
        const groupMap = this.groups.get(key);
        if (!groupMap.has(groupValue)) groupMap.set(groupValue, []);
        groupMap.get(groupValue).push(item);
      });
    });
  }

  get(id) {
    return this.byId.get(String(id));
  }

  getGroup(key, value) {
    return this.groups.get(key)?.get(value) || [];
  }

  values() {
    return Array.from(this.byId.values());
  }
}
