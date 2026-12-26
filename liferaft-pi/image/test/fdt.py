"""Changes the list of hardware (a device tree) that a Raspberry Pi starts with.

The pretend Pi starts without USB. This switches on the socket that the pretend hardware has.
"""
import struct

BEGIN, END, PROP, LAST = 1, 2, 3, 9


class Node:
    def __init__(self, name):
        self.name, self.props, self.nodes = name, {}, []

    def at(self, path):
        node = self
        for part in path.split("/"):
            node = next(n for n in node.nodes if n.name == part)
        return node


def read(data):
    magic, _, structure, strings, reserved, *_ = struct.unpack_from(">5I", data)
    assert magic == 0xD00DFEED
    at, stack, root = structure, [], None
    text = lambda start: data[start:data.index(b"\0", start)].decode()
    while True:
        (token,) = struct.unpack_from(">I", data, at)
        at += 4
        if token == BEGIN:
            node = Node(text(at))
            at += (len(node.name) + 4) & ~3
            if stack:
                stack[-1].nodes.append(node)
            else:
                root = node
            stack.append(node)
        elif token == END:
            stack.pop()
        elif token == PROP:
            length, name = struct.unpack_from(">2I", data, at)
            stack[-1].props[text(strings + name)] = data[at + 8:at + 8 + length]
            at += (8 + length + 3) & ~3
        elif token == LAST:
            return root, data[reserved:structure]


def write(root, reserved):
    names, strings, out = {}, bytearray(), bytearray()
    pad = lambda b: b + b"\0" * (-len(b) % 4)

    def put(node):
        out.extend(struct.pack(">I", BEGIN) + pad(node.name.encode() + b"\0"))
        for name, value in node.props.items():
            if name not in names:
                names[name] = len(strings)
                strings.extend(name.encode() + b"\0")
            out.extend(struct.pack(">3I", PROP, len(value), names[name]) + pad(value))
        for child in node.nodes:
            put(child)
        out.extend(struct.pack(">I", END))

    put(root)
    out.extend(struct.pack(">I", LAST))
    # An empty entry of 16 bytes ends the list of reserved places.
    reserved = reserved[: next(i for i in range(0, len(reserved), 16) if not any(reserved[i:i + 16])) + 16]
    structure = 40 + len(reserved)
    total = structure + len(out) + len(strings)
    head = struct.pack(">10I", 0xD00DFEED, total, structure, structure + len(out), 40, 17, 16, 0, len(strings), len(out))
    return head + reserved + bytes(out) + bytes(strings)


def with_usb(data):
    """The same Pi with one USB socket. A real Pi 4 has its sockets elsewhere, behind hardware that nobody pretends to be."""
    root, reserved = read(data)
    socket = root.at("soc/usb@7e980000")
    socket.props.pop("power-domains", None)
    socket.props.update(compatible=b"brcm,bcm2835-usb\0", status=b"okay\0", dr_mode=b"host\0")
    return write(root, reserved)
