// Sample Verilog for the "从 Verilog 生成电路" dialog. Each one is checked in the unit
// tests: it synthesizes without warnings and behaves like Icarus Verilog.

export interface VerilogSample {
  id: string;
  name: string;
  src: string;
}

export const VERILOG_SAMPLES: VerilogSample[] = [
  {
    id: 'counter7',
    name: '数码管计数器',
    src: `// 数码管计数器：每个时钟上升沿加 1，0~9 循环，
// 再用 case 语句译成七段数码管的 a~g（seg[0] 是 a）。
// 名字带 seg 的 7 位输出会变成数码管。
module counter7 (
  input clk,
  input rst,              // 1：清零
  output reg [3:0] count,
  output reg [6:0] seg
);
  always @(posedge clk or posedge rst)
    if (rst) count <= 0;
    else if (count == 9) count <= 0;
    else count <= count + 1;

  always @* begin
    case (count)
      4'd0: seg = 7'b0111111;
      4'd1: seg = 7'b0000110;
      4'd2: seg = 7'b1011011;
      4'd3: seg = 7'b1001111;
      4'd4: seg = 7'b1100110;
      4'd5: seg = 7'b1101101;
      4'd6: seg = 7'b1111101;
      4'd7: seg = 7'b0000111;
      4'd8: seg = 7'b1111111;
      4'd9: seg = 7'b1101111;
      default: seg = 7'b0000000;
    endcase
  end
endmodule
`
  },
  {
    id: 'seqdet',
    name: '序列检测器（状态机）',
    src: `// 摩尔型状态机：输入依次出现 1、0、1、1 时，found 亮一个周期。
// 拨动 din，每个时钟上升沿读一位。
module seqdet (
  input clk,
  input rst,      // 1：回到初始状态
  input din,
  output found,
  output [2:0] state_out
);
  localparam S0 = 3'd0, S1 = 3'd1, S2 = 3'd2, S3 = 3'd3, S4 = 3'd4;
  reg [2:0] state;

  always @(posedge clk) begin
    if (rst) state <= S0;
    else case (state)
      S0: state <= din ? S1 : S0;
      S1: state <= din ? S1 : S2;
      S2: state <= din ? S3 : S0;
      S3: state <= din ? S4 : S2;
      S4: state <= din ? S1 : S2;
      default: state <= S0;
    endcase
  end

  assign found = (state == S4);
  assign state_out = state;
endmodule
`
  },
  {
    id: 'alu',
    name: '4 位 ALU',
    src: `// 4 位运算器：op 选择 加 / 减 / 与 / 异或，
// 另外给出“结果为 0”和“a < b”两个标志。
module alu (
  input  [3:0] a,
  input  [3:0] b,
  input  [1:0] op,
  output reg [3:0] y,
  output zero,
  output lt
);
  always @* begin
    case (op)
      2'b00: y = a + b;
      2'b01: y = a - b;
      2'b10: y = a & b;
      default: y = a ^ b;
    endcase
  end

  assign zero = (y == 0);
  assign lt = a < b;
endmodule
`
  },
  {
    id: 'lfsr',
    name: '伪随机数（LFSR）',
    src: `// 8 位线性反馈移位寄存器：每个时钟左移一位，
// 最低位填入几个抽头的异或，255 个状态循环一遍。
module lfsr (
  input clk,
  output reg [7:0] r = 8'h01,
  output bit7
);
  always @(posedge clk)
    r <= {r[6:0], r[7] ^ r[5] ^ r[4] ^ r[3]};

  assign bit7 = r[7];
endmodule
`
  },
  {
    id: 'hello',
    name: '终端打印一行字',
    src: `// 用 ROM 存一句话，每个时钟把一个字符写到终端上。
// $write("%c", …) 会变成终端，字符串常量会变成 ROM 的内容。
module hello (
  input clk,
  output done
);
  localparam MSG = "Hello, Verilog!";
  localparam N = 15;

  reg [7:0] text [0:15];
  reg [3:0] i = 0;
  integer k;

  initial
    for (k = 0; k < N; k = k + 1)
      text[k] = MSG[8 * (N - 1 - k) +: 8];

  always @(posedge clk)
    if (!done) begin
      $write("%c", text[i]);
      i <= i + 1;
    end

  assign done = (i == N);
endmodule
`
  },
  {
    id: 'adder',
    name: '模块实例：行波进位加法器',
    src: `// 一位全加器做成模块，用四个实例串成 4 位加法器。
// 每个模块会变成一个芯片，双击芯片可以看里面的门。
module full_adder (input a, input b, input cin, output s, output cout);
  assign s = a ^ b ^ cin;
  assign cout = (a & b) | (cin & (a ^ b));
endmodule

module adder4 (
  input  [3:0] a,
  input  [3:0] b,
  output [4:0] sum
);
  wire [4:0] c;
  assign c[0] = 1'b0;
  full_adder fa0 (a[0], b[0], c[0], sum[0], c[1]);
  full_adder fa1 (a[1], b[1], c[1], sum[1], c[2]);
  full_adder fa2 (a[2], b[2], c[2], sum[2], c[3]);
  full_adder fa3 (a[3], b[3], c[3], sum[3], c[4]);
  assign sum[4] = c[4];
endmodule
`
  }
];
