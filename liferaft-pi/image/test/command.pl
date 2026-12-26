# command.pl FOLDER   A pretend Life Raft Command on port 4318. It has no key: it shows what came, and the answer is made elsewhere.
use strict;
use IO::Socket::INET;
my $at = $ARGV[0];
my $door = IO::Socket::INET->new(LocalPort => 4318, Listen => 5, ReuseAddr => 1) or die "$!";
while (my $c = $door->accept) {
    my ($head, $body) = ("", "");
    while (my $line = <$c>) { last if $line =~ /^\r?\n$/; $head .= $line; }
    read($c, $body, $1) if $head =~ /content-length: *(\d+)/i;
    next unless $head;
    unlink "$at/out";
    open(my $f, ">", "$at/.in"); print $f unpack("H*", $head), "\n", unpack("H*", $body), "\n"; close $f;
    rename "$at/.in", "$at/in";
    for (1 .. 200) { last if -e "$at/out"; select(undef, undef, undef, 0.1); }
    if (open(my $o, "<", "$at/out")) { local $/; my $all = <$o>; print $c $all; }
    close $c;
}
