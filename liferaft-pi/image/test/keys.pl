# keys.pl HEX   A person at the hub's own keyboard. The kernel gets a pretend one, and its keys are pressed one after the
# other. The text comes as hex digits, so nothing in it can mean something to a shell on the way.
use strict;
use Fcntl;
my (%key, %shift);
sub row {
    my ($first, $plain, $shifted) = @_;
    my @shifted = split //, $shifted;
    for my $c (split //, $plain) { $key{$c} = $first; my $s = shift @shifted; $shift{$s} = $first if defined $s; $first++; }
}
row(2, "1234567890-=\b\t", "!@#\$%^&*()_+");
row(16, "qwertyuiop[]\n", "QWERTYUIOP{}");
row(30, "asdfghjkl;'`", "ASDFGHJKL:\"~");
row(43, "\\zxcvbnm,./", "|ZXCVBNM<>?");
@key{" ", "\e"} = (57, 1);

sysopen(my $u, "/dev/uinput", O_WRONLY) or die "no pretend keyboard: $!";
ioctl($u, 0x40045564, 1) or die "$!";
ioctl($u, 0x40045565, 0 + $_) or die "$!" for 1 .. 120;
syswrite($u, pack("a80 S4 L l256", "Pretend keyboard", 3, 1, 1, 1, 0, (0) x 256)) or die "$!";
ioctl($u, 0x5501, 0) or die "$!";
sub rest { select(undef, undef, undef, $_[0]) }
sub event { syswrite($u, pack("q2 S S l", 0, 0, @_)); syswrite($u, pack("q2 S S l", 0, 0, 0, 0, 0)); rest(0.03); }
rest(1);
for my $c (split //, pack("H*", $ARGV[0])) {
    my $held = exists $shift{$c};
    my $code = $held ? $shift{$c} : $key{$c};
    die "no key for this" unless defined $code;
    event(1, 42, 1) if $held;
    event(1, $code, 1);
    event(1, $code, 0);
    event(1, 42, 0) if $held;
    rest(0.1);
}
rest(0.5);
